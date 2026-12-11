// The Make screen's one read (GET /api/content/:id/make) and its estimates (GET .../looks/estimates). P1D D2.
// Built on the Script screen's answer (service.js looksView: lines, looks, madeAs) and the pictures of frames.js: nothing of
// those is copied. This file adds the time of each line, which looks can be made now, the estimates from his own history, the
// state of each shot, the voice and the queue. It only reads: no version, no job, no approval is touched.
import { getItem, currentVersion } from '../content/store.js';
import { listPicks } from '../ai-picks/store.js';
import { checkUndo } from '../ai-picks/undo.js';
import { looksAvailability } from './availability.js';
import { withClipStates } from './clip-rows.js';
import { lookOfPoint } from './from-storyboard.js';
import { LOOK_KEYS } from './catalog.js';
import { estimateLook } from './estimate.js';
import { allSamples } from './history.js';
import { makeSignals } from './make-signals.js';
import { voiceOf } from './make-voice.js';
import { pictureCheck, previewsRoot } from './preview-files.js';
import { withRisoStates } from './riso-rows.js';
import { heavyQueue, queueCounts, shotsOf } from './shot-rows.js';
import { looksView } from './service.js';
import { lineHash } from './text-hash.js';

const freeze = Object.freeze;
const round2 = (n) => Math.round(n * 100) / 100;
const SCHEDULED = freeze(['scheduled', 'scheduled_remote']);

/** The package of the script he can read, or null (no script yet, or a video made from his recording). */
const readablePackage = (db, view, contentId) => {
  const version = currentVersion(db, contentId);
  return version && view.script.state !== 'recording' ? version.package : null;
};

/** Everything the Mix route needs to know about one video and this PC. Reads only; 404 for an unknown video. */
export async function readEnvironment(ctx, contentId, { canWrite, checks, deps }) {
  const view = looksView(ctx, contentId, { canWrite });
  const pkg = readablePackage(ctx.db, view, contentId);
  const signals = await makeSignals(ctx, pkg, deps);
  const availability = looksAvailability({ checks, settings: ctx.settings, signals, looks: LOOK_KEYS });
  return freeze({ view, pkg, signals, availability });
}

/** True when the video (its current version) already shows this line with the look it has now: after an apply, a Real screen page is in it. */
const shownInVideo = (pkg, line) => {
  const scene = pkg?.scenes?.find((s) => s.id === line.lineId);
  return Boolean(scene && line.look && lookOfPoint(scene, null).look === line.look);
};

/** Each line with its start and end: measured when the voice is this script's, else "about" from the script's pace. */
function timedLines(view, voice, pkg) {
  const measured = voice.measured ? voice.scenes : null;
  const seconds = measured ? round2(measured.at(-1).end) : view.seconds;
  const lines = view.lines.map((line, i) => {
    const start = measured ? round2(measured[i].start) : line.at;
    const end = measured ? round2(measured[i].end) : Math.max(start, view.lines[i + 1]?.at ?? seconds ?? start);
    return freeze({
      lineId: line.lineId, n: line.n, role: line.role, text: line.narration, start, end, timeApprox: !measured,
      look: line.look, source: line.source, reason: line.reason, rev: line.rev, frame: line.frame, pickId: line.pickId,
      inVideo: shownInVideo(pkg, line),
    });
  });
  return { lines: freeze(lines), seconds };
}

/** { lineId, byLook: { look: estimate } } for every line and every look, from the finished runs only (`samples` = allSamples). */
function estimateRows(lines, samples) {
  return freeze(lines.map((line) => freeze({
    lineId: line.lineId,
    byLook: freeze(Object.fromEntries(LOOK_KEYS.map((look) => [look, estimateLook({ look, shotSeconds: line.end - line.start, samples: samples[look] })]))),
  })));
}

/** Minutes left for the shots not made yet; null (not 0) when the only shots left have no history. */
function totalsOf(rows, shots) {
  const byLine = new Map(rows.map((r) => [r.lineId, r.byLook]));
  let minutes = 0;
  let known = 0;
  let unknown = 0;
  for (const shot of shots.filter((s) => s.state !== 'ready')) {
    const estimate = byLine.get(shot.lineId)?.[shot.look];
    if (estimate?.basis === 'instant') continue;
    if (Number.isFinite(estimate?.minutes)) {
      minutes += estimate.minutes;
      known += 1;
    } else {
      unknown += 1;
    }
  }
  return freeze({ remainingMinutes: known || !unknown ? minutes : null, unknownShots: unknown });
}

/** The timed lines, the voice, the shots, the queue and the estimates: what does not depend on this PC's checks. */
function boardOf(ctx, contentId, view, pkg, deps) {
  const { db, dataDir } = ctx;
  const voice = voiceOf(db, dataDir, contentId, pkg);
  const { lines, seconds } = timedLines(view, voice, pkg);
  const rows = estimateRows(lines, (deps?.samples ?? allSamples)(db));
  const queue = heavyQueue(db);
  const minutesFor = (look, lineId) => {
    const minutes = rows.find((r) => r.lineId === lineId)?.byLook[look]?.minutes;
    return minutes > 0 ? minutes : null;
  };
  const shotLines = lines.map((l, i) => freeze({ lineId: l.lineId, look: l.look, frame: l.frame, textHash: lineHash(view.lines[i].narration) }));
  const versionId = currentVersion(db, contentId)?.id ?? null;
  const made = shotsOf(db, { contentId, versionId, lines: shotLines, queue, minutesFor, hasPicture: pictureCheck({ root: previewsRoot(dataDir), contentId, versionId }) });
  const withClips = withClipStates(db, { contentId, versionId, shots: made, pkg }); // an AI clip is a run of ai-clips.js, not a shot.render job
  const shots = withRisoStates(db, { contentId, versionId, shots: withClips, minutesFor }); // Paper drawing is the video's one riso run
  return freeze({ voice, lines, seconds, queue, shots, estimates: freeze({ lines: rows, totals: totalsOf(rows, shots) }) });
}

/** GET /api/content/:id/looks/estimates. */
export function estimatesView(ctx, contentId, deps) {
  const view = looksView(ctx, contentId, { canWrite: false });
  return boardOf(ctx, contentId, view, readablePackage(ctx.db, view, contentId), deps).estimates;
}

const itemOf = (db, view, contentId) => {
  const item = getItem(db, contentId);
  const post = db.get(`SELECT 1 AS found FROM posts WHERE content_id = ? AND state IN (${SCHEDULED.map(() => '?').join(',')}) LIMIT 1`, contentId, ...SCHEDULED);
  return freeze({ id: item.id, title: view.title, lang: view.lang, state: item.state, approved: Boolean(item.approved_version_id), scheduled: Boolean(post) });
};

/** The newest look pick that Undo can still put back, or null. */
const undoablePick = ({ db, settings, log }, contentId) => listPicks(db, contentId, { kind: 'look', open: true }).find((p) => checkUndo({ db, settings, log }, p).undoable)?.id ?? null;

function screenState(view, pkg) {
  if (view.script.state === 'recording') return 'recording';
  if (!pkg) return 'no_script';
  return view.lines.length ? 'ready' : 'no_lines';
}

/** GET /api/content/:id/make. `checks` = GET /api/preflight's checks, or null when they did not load. */
export async function makeState(ctx, contentId, { canWrite, checks, deps }) {
  const { view, pkg, availability } = await readEnvironment(ctx, contentId, { canWrite, checks, deps });
  const board = boardOf(ctx, contentId, view, pkg, deps);
  const { voice } = board;
  return freeze({
    item: itemOf(ctx.db, view, contentId),
    state: screenState(view, pkg),
    madeAs: view.madeAs,
    canWrite: view.canWrite,
    seconds: board.seconds,
    unplanned: view.unplanned,
    pickId: undoablePick(ctx, contentId),
    lines: board.lines,
    looks: freeze(view.looks.map((l) => freeze({ ...l }))),
    availability,
    estimates: board.estimates,
    shots: board.shots,
    voice: freeze({ assetId: voice.assetId, matches: voice.matches, measured: voice.measured, audioUrl: voice.audioUrl }),
    queue: queueCounts(board.queue),
  });
}
