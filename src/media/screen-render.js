// Screen tutorial mode inside the render (docs/SCREEN-TUTORIAL.md): which file each screen recording plays from (its
// clean copy: private details blurred, a filmed screen steadied), how its time is mapped (loading and waiting sped
// through, the action at its real speed), where its zoom goes (his clicks first, then what changed), and what the
// render records about it for QC. render.js keeps only small hooks into this.
import { parseJson } from '../core/util.js';
import { cursorBoxes } from './cursor-track.js';
import { ensureScreenAnalysis, screenSourcePath, SCREEN_ANALYSIS_VERSION } from './screen-analyze.js';
import { setptsExpr, timeMapFor, toOutputTime } from './screen-activity.js';

// Change this when the way a screen recording is edited changes (time map, click zoom), so older renders are redone.
export const SCREEN_EDIT_VERSION = 1;

// The zoom starts moving this long before his click, so the view is there when the click lands.
const CLICK_LEAD = 0.45;
// What changes on screen just after a click (a menu opening, a button pressing) is the click's own result: the zoom
// is already there, so those changes do not move it again.
const CLICK_RESULT_BEFORE = 0.3;
const CLICK_RESULT_AFTER = 1.2;
// Under this, the speed-up is too small to mention.
const NOTED_IDLE_SECONDS = 0.3;

/** The screen-recording rows among `rows` (a scene's clip assets), once each. */
export function screenAssets(rows) {
  const byId = new Map();
  for (const a of rows) if (a?.kind === 'screen_recording' && !byId.has(a.id)) byId.set(a.id, a);
  return [...byId.values()];
}

/**
 * Scan each screen recording before anything reads it (a valid earlier scan is reused, so this is quick after the
 * first time). Returns Map(assetId → { path, meta, name }): `path` is the file every read must take. A scan that
 * fails leaves the original playing and QC asks for his eyes; when the record says something was hidden and no copy
 * hides it, the render stops instead (screenSourcePath).
 */
export async function screenSources(db, assets, { settings, log = () => {}, signal } = {}) {
  const out = new Map();
  for (const asset of assets) {
    const meta = await ensureScreenAnalysis({ db, asset, settings, log, signal });
    const fresh = db.get('SELECT * FROM assets WHERE id = ?', asset.id) ?? asset;
    out.set(asset.id, { path: screenSourcePath(fresh, settings), meta: meta ?? null, name: fresh.original_name });
  }
  return out;
}

/** A scene's clip source, with its screen recording playing from the clean copy. */
export function withScreenSource(src, screens) {
  const s = src?.asset?.kind === 'screen_recording' ? screens.get(src.asset.id) : null;
  return s && s.path && s.path !== src.asset.path ? { ...src, asset: { ...src.asset, path: s.path } } : src;
}

/**
 * The screen recordings' part of a render's fingerprint, read from the database only (no scan): each one's clean
 * copy, so a new scan or a detail he marked "not private" renders again, and the switches that change the edit.
 * His always-blur words never go in (they change the clean copy instead, and fingerprints are stored). Only the scan's
 * version and file are checked here, not its settings hash: the cloud gets no always-blur words, so its hash differs,
 * and the same clean copy must give the same fingerprint there and here (a changed word re-scans before the render).
 */
export function screenKey(assets, settings) {
  if (!assets.length) return null;
  const st = settings.production.screenTutorial ?? {};
  return {
    v: SCREEN_EDIT_VERSION,
    scan: SCREEN_ANALYSIS_VERSION,
    idle: st.idleSpeedUp ? st.idleMaxSpeed : 0,
    follow: Boolean(st.followCursor),
    files: assets.map((a) => {
      const m = parseJson(a.meta_json, {})?.screen;
      const current = m && m.v === SCREEN_ANALYSIS_VERSION && m.sha === a.sha256;
      return current ? (m.clean?.sha ?? `plain:${m.sha}`) : 'unscanned';
    }),
  };
}

/**
 * A recording plan that speeds through its loading and waiting first (the action keeps its real speed), or null when
 * there is nothing to compress. `factor` stays the average speed, so the cold open and older readers still work.
 */
export function idlePlan({ clipStart, available, duration, activity, idleMax, activeMax }) {
  if (!activity?.length || !(idleMax > 1)) return null;
  const map = timeMapFor(activity, { clipStart, available, duration, idleMax, activeMax });
  if (!map) return null;
  return {
    clipStart,
    duration,
    factor: map.sourceSpan / duration,
    cut: Boolean(map.cut),
    ...(map.speedUp > 1.01 ? { speedUp: map.speedUp } : {}),
    timeMap: map.segments,
    sourceSpan: map.sourceSpan,
    idleSaved: map.idleSaved,
  };
}

const mapOf = (plan) => (plan?.timeMap ? { segments: plan.timeMap, sourceSpan: plan.sourceSpan } : null);

/** The FFmpeg filters that take a recording's time: its time map, or one speed for the whole part. */
export function recordingTiming(recording) {
  const start = (recording?.clipStart ?? 0).toFixed(3);
  const map = mapOf(recording);
  if (map) return `trim=start=${start}:duration=${map.sourceSpan.toFixed(3)},setpts=PTS-STARTPTS,setpts='${setptsExpr(map)}/TB'`;
  return `trim=start=${start}${recording?.sourceSpan!==undefined ? `:duration=${recording.sourceSpan.toFixed(3)}` : ''},setpts=(PTS-STARTPTS)/${(recording?.factor ?? 1).toFixed(4)}`;
}

/** His clicks (and resting points) inside the part a plan shows, as zoom boxes timed from the part's start. */
export function clickBoxesFor(cursor, { clipStart, span }) {
  if (!cursor) return [];
  const inPart = (list) => (list ?? []).filter(([t]) => t >= clipStart && t <= clipStart + span).map(([t, x, y]) => [t - clipStart, x, y]);
  return cursorBoxes({ path: inPart(cursor.path), clicks: inPart(cursor.clicks) }, { lead: CLICK_LEAD });
}

/**
 * The boxes the zoom follows, in the order they happen: his clicks lead, and a change just after a click is that
 * click's result (dropped). With a time map, every time is moved to the edited clock.
 */
export function zoomBoxes(changes, clicks, plan = null) {
  const realClicks = clicks.filter((k) => !k.dwell);
  const kept = changes.filter((c) => !realClicks.some((k) => c.t >= k.t - CLICK_RESULT_BEFORE && c.t <= k.t + CLICK_LEAD + CLICK_RESULT_AFTER));
  const all = [...clicks, ...kept].sort((a, b) => a.t - b.t);
  const map = mapOf(plan);
  return map ? all.map((b) => ({ ...b, t: toOutputTime(map, b.t) })) : all;
}

/** The note a plan earns in the render's records (QC lists it), or null. Never says "cut": that word is the fit check's. */
export function idleNote(plan, idleMax) {
  return plan?.idleSaved > NOTED_IDLE_SECONDS ? `loading and waiting sped through (${plan.idleSaved.toFixed(1)} s of it, up to ${idleMax}×)` : null;
}

/** What the render records about each screen recording (timings_json.screen; QC's privacy.screen_scan reads it). */
export function screenTimings(screens, idleSavedById = {}) {
  return [...screens.entries()].map(([assetId, { meta, name }]) => {
    const items = meta?.privacy?.items ?? [];
    const shown = items.filter((x) => !x.keep);
    const kinds = {};
    for (const x of shown) kinds[x.kind] = (kinds[x.kind] ?? 0) + 1;
    return {
      assetId,
      name,
      status: meta?.privacy?.status ?? 'not_scanned',
      // Frames really read (0 is never "nothing found"), and a scan made with other settings (QC warns on both).
      frames: meta?.privacy?.frames ?? null,
      stale: Boolean(meta?.stale),
      items: items.length,
      blurred: meta?.clean?.blurred ?? 0,
      kept: items.length - shown.length,
      kinds,
      cleanSha: meta?.clean?.sha ?? null,
      stabilized: Boolean(meta?.clean?.stabilized),
      idleSaved: Math.round((idleSavedById[assetId] ?? 0) * 10) / 10,
      cursor: meta?.cursor?.clicks?.length ?? 0,
    };
  });
}
