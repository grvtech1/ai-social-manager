// What the Make screen needs to know about the video and this PC before it can say which looks can be made (P1D D2). It feeds
// looksAvailability (availability.js), which holds the rules. Everything here only reads: settings, the video's package, the
// take list, the 3D set-up, the Paper pack, the Kaggle token and week. A part that cannot be read is null ("not checked"),
// never a guess, so the screen never shows a look as ready on a guess.
//   makeSignals(ctx, pkg, deps?) -> { madeAs, hasFace, engineMissing, risoPack, clipsToken, kaggleOver, hasSource, hasBrowser, shotAdapters }
// ctx = { db, settings, secrets, log? }; pkg = the video's current package, or null when it has no script. `deps` replaces the
// readers: { engineMissing, hasBrowser, risoPack, kaggleOver } (each (ctx) => value; the route passes the minute-long cached ones of
// shared-reads.js) and { signals } (values that win over what was read, for tests).
import { paths } from '../config.js';
import { slotFor, usageByOwner, overBudget } from '../cloud/accounts.js';
import { TAKE_KIND } from '../content/takes-job.js';
import { resolveEngineConfig } from '../reels/engine-config.js';
import { engineDiscover, missingEngineTools } from '../reels/engine-setup.js';
import { browserCandidates } from '../media/cdp.js';
import { getActivePack } from '../riso/engine/pack.js';
import { SHOT_ADAPTERS } from './availability.js';

// The looks that have a shot maker today are SHOT_ADAPTERS in availability.js (3D, Paper drawing and AI clip are added there
// when their makers land: D7, D6, D5). It is re-exported so there is one list.
export { SHOT_ADAPTERS };

/** The ids of what the 3D engine is missing on this PC (Chrome too), or null when that cannot be checked. */
async function engineTools({ settings }) {
  return missingEngineTools(resolveEngineConfig({ settings: settings?.engineReels }), undefined, await engineDiscover());
}

/** True when the busiest Kaggle account is out of hours this week (the same account the PC check names), else false. */
function kaggleWeekOver({ db, settings }) {
  const [owner] = Object.entries(usageByOwner(db)).sort((a, b) => b[1] - a[1])[0] ?? [];
  return owner ? overBudget(db, settings, owner) : false;
}

/** What is read from this PC, each as (ctx) => value. The slow ones are shared for a minute by shared-reads.js. */
export const defaultReaders = Object.freeze({
  engineMissing: engineTools,
  hasBrowser: () => browserCandidates().length > 0, // the browser the Real screen capture opens (Chrome or Edge)
  risoPack: () => getActivePack(paths.data),
  kaggleOver: kaggleWeekOver,
});

/** Runs one reader; when it throws the answer is `fallback` and the reason goes to the log. */
async function attempt(ctx, name, read, fallback) {
  try {
    return await read();
  } catch (err) {
    ctx.log?.warn?.(`Make screen: could not check ${name} (${err.message})`);
    return fallback;
  }
}

/** A real presenter (a photo or avatar counts as one, "none" does not). */
const presenterOf = (pkg) => (pkg?.presenter && pkg.presenter.mode !== 'none' ? pkg.presenter : null);

/** His face is available: the presenter has a clip, or the take plan names a take, or any take of his is saved. */
function hasFaceVideo(db, pkg) {
  const presenter = presenterOf(pkg);
  if (!presenter) return false;
  if (presenter.assetId || (pkg.takePlan?.points ?? []).length > 0) return true;
  return Boolean(db.get('SELECT 1 AS found FROM assets WHERE kind = ? LIMIT 1', TAKE_KIND));
}

const hasPageToShow = (pkg) => (pkg.sources ?? []).length > 0 || (pkg.scenes ?? []).some((s) => s.broll?.kind === 'page');

export async function makeSignals(ctx, pkg, deps = {}) {
  const { db, settings, secrets } = ctx;
  const read = { ...defaultReaders, ...deps };
  const engineMissing = await attempt(ctx, 'the 3D set-up', () => read.engineMissing(ctx), null);
  const risoPack = await attempt(ctx, 'the Paper drawing pack', () => read.risoPack(ctx), null);
  const kaggleOver = await attempt(ctx, 'the Kaggle hours', () => read.kaggleOver(ctx), null);
  const hasBrowser = await attempt(ctx, 'the browser', () => read.hasBrowser(ctx), null);
  const clipsToken = await attempt(ctx, 'the Kaggle sign-in', () => Boolean(slotFor(settings ?? {}, secrets, 'clips')), false);
  return Object.freeze({
    madeAs: pkg ? (presenterOf(pkg) ? 'face' : 'ai') : undefined,
    hasFace: pkg ? hasFaceVideo(db, pkg) : undefined,
    engineMissing: Array.isArray(engineMissing) ? Object.freeze([...engineMissing]) : null,
    risoPack: risoPack ?? null,
    clipsToken,
    kaggleOver: typeof kaggleOver === 'boolean' ? kaggleOver : null,
    hasSource: pkg ? hasPageToShow(pkg) : undefined,
    hasBrowser: typeof hasBrowser === 'boolean' ? hasBrowser : null,
    shotAdapters: SHOT_ADAPTERS,
    ...deps.signals,
  });
}
