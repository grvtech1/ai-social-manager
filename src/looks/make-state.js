// The Make screen's one read (GET /api/content/:id/make) and its estimates (GET .../looks/estimates). P1D D2.
// Built on the Script screen's answer (service.js looksView: lines, looks, madeAs) and the pictures of frames.js: nothing of
// those is copied. This file adds the time of each line, which looks can be made now, the estimates from his own history, the
// state of each shot, the voice and the queue. It only reads: no version, no job, no approval is touched.
import { getItem, currentVersion } from '../content/store.js';
import { clockNow } from '../content/video-clock.js';
import { listPicks } from '../ai-picks/store.js';
import { checkUndo } from '../ai-picks/undo.js';
import { looksAvailability, looksCapabilities } from './availability.js';
import { clipLinesOf, readyClips, withClipStates } from './clip-rows.js';
import { lookOfPoint } from './from-storyboard.js';
import { lineEvidence } from './line-evidence.js';
import { lineTiming, tooLongFor3d } from './line-seconds.js';
import { LOOK_KEYS } from './catalog.js';
import { CLIPS_PER_MIX } from './limits.js';
import { withEngineRecords } from './engine-record.js';
import { estimateLook } from './estimate.js';
import { allSamples } from './history.js';
import { makeSignals } from './make-signals.js';
import { clipVoice, voiceOf } from './make-voice.js';
import { pictureCheck, previewsRoot } from './preview-files.js';
import { modelObjects } from '../reels/engine-config.js';
import { NOTHING, objectName, whatToShow } from '../reels/what-to-show.js';
import { risoLineCount } from './adapters/riso-still.js';
import { linesWithoutPage } from './adapters/screen-render.js';
import { withPickStates } from './pick-rows.js';
import { withRisoStates } from './riso-rows.js';
import { masterReady } from './shot-apply.js';
import { blockFor, newShotBlock, shotBlocks, shownThere } from './shot-blocks.js';
import { heavyQueue, queueCounts, shotsOf } from './shot-rows.js';
import { looksView } from './service.js';
import { lineHash } from './text-hash.js';
import { withThreeDStates } from './three-d-rows.js';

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
  const versionId = currentVersion(ctx.db, contentId)?.id ?? null; // read with the lines, before anything awaits: what the screen shows
  // Paper drawing is made only from a Hinglish video (the item's language, as the Paper run itself checks).
  const hinglish = getItem(ctx.db, contentId).language === 'hinglish';
  const signals = await makeSignals(ctx, pkg, { ...deps, signals: { hinglish, ...deps?.signals } });
  const availability = looksAvailability({ checks, settings: ctx.settings, signals, looks: LOOK_KEYS });
  const capabilities = looksCapabilities({ signals, looks: LOOK_KEYS }); // what each look can do, apart from "can be made now"
  return freeze({ view, pkg, versionId, signals, availability, capabilities });
}

/**
 * True when the video (its current version) already shows this line with the look it has now: after an apply, a Real screen page is
 * in it. A page or recording whose file is gone from this PC is not "in the video" any more (`proof` = line-evidence.js's entry).
 */
const shownInVideo = (pkg, line, proof) => {
  const scene = pkg?.scenes?.find((s) => s.id === line.lineId);
  return Boolean(scene && line.look && lookOfPoint(scene, null).look === line.look && (!proof?.kind || proof.onDisk));
};

/**
 * What the screen shows about a line's proof (line-evidence.js): { kind, status } for a demo step, { kind, status: null } for a
 * line outside a demo that names its page or recording (a recording plays as it is), or null for a line with no proof.
 */
const evidenceView = (proof) => (proof ? freeze({ kind: proof.kind, status: proof.status }) : null);

/** Why this line's look cannot go in (shot-blocks.js blockFor: a clip or page the video already shows is not newly blocked), or null. */
const blockOf = (pkg, blocks, line) => blockFor(pkg, blocks, line.lineId, line.look);
/** The block a NEW run on this line would meet, for a line that is exempt from blockOf (a clip or page the video already shows): the remake route refuses it, so the screen does not offer Make it again. */
const remakeBlockOf = (pkg, blocks, line) => newShotBlock(pkg, blocks, line.lineId, line.look);

/** The looks that can not be chosen on this line, with why: { look: 'media' | 'opening' | 'first' | 'demo' (shot-blocks.js) | 'clips' (two other lines used the AI clips of this video) | 'picks' (with the lines that have the look, two others take them) }.
 * The first of the two is the make's own limit, by what was made (remake-service.js assertClipRoom: a line with a clip of its own always may); the second is that of Next: Check, by the looks (apply-service.js), and a line that has the look already is not asked it. */
function shutLooks(pkg, blocks, line, { clipRuns, made }, picked) {
  const plays = (look, block) => look === 'clip' && (block === 'first' || block === 'demo') && (Boolean(made[line.lineId]) || shownThere(pkg, line.lineId, look)); // made already: the video plays it there
  const why = LOOK_KEYS.map((look) => [look, newShotBlock(pkg, blocks, line.lineId, look)]).filter(([look, block]) => block && !plays(look, block));
  const used = clipRuns.has(line.lineId) ? [] : [...clipRuns];
  const taken = line.look === 'clip' ? used : [...new Set([...used, ...picked])];
  const full = used.length >= CLIPS_PER_MIX ? 'clips' : taken.length >= CLIPS_PER_MIX ? 'picks' : null;
  return freeze({ ...(full ? { clip: full } : {}), ...Object.fromEntries(why) });
}

/** Where each line stands: { scenes: [{ start, end }], seconds } from the video his takes make (`clock`: video-clock.js), else from the voice when it is this script's, else null. */
function placesOf(view, voice, clock) {
  const own = view.lines.map((l) => clock?.scenes[l.lineId]);
  if (own.length && own.every(Boolean)) return { scenes: own.map((s) => ({ start: s.start, end: s.start + s.seconds })), seconds: clock.seconds };
  return voice.measured ? { scenes: voice.scenes, seconds: voice.scenes.at(-1).end } : null;
}

/** Each line with its start and end: measured when they are known (placesOf), else "about" from the script's pace. `blocks` = shot-blocks.js (a 3D, Paper, AI clip or Real screen line says why its look cannot go in). */
function timedLines(view, voice, clock, pkg, evidence, blocks, objects, pageless, ofClips) {
  const picked = view.lines.filter((l) => l.look === 'clip').map((l) => l.lineId);
  const places = placesOf(view, voice, clock);
  const measured = places?.scenes;
  const seconds = places ? round2(places.seconds) : view.seconds;
  const lines = view.lines.map((line, i) => {
    const start = measured ? round2(measured[i].start) : line.at;
    const end = measured ? round2(measured[i].end) : Math.max(start, view.lines[i + 1]?.at ?? seconds ?? start);
    const timing = lineTiming(view, voice, i); // the one length of this line: shown, checked for 3D and given to its shot job
    const show = whatToShow({ narration: line.narration, objects });
    return freeze({
      lineId: line.lineId, n: line.n, role: line.role, text: line.narration, start, end, timeApprox: !measured,
      look: line.look, source: line.source, reason: line.reason, rev: line.rev, frame: line.frame, pickId: line.pickId,
      inVideo: shownInVideo(pkg, line, evidence.get(line.lineId)),
      evidence: evidenceView(evidence.get(line.lineId)),
      timing,
      long3d: tooLongFor3d(timing.seconds),
      noPage: pageless.has(line.lineId), // Real screen has nothing to show here
      shut: shutLooks(pkg, blocks, line, ofClips, picked), // the looks the panel does not offer here
      nothing3d: !show, // no object and no name: only Repair can be made
      show3d: show?.why ?? NOTHING, // what a 3D shot of this line would show, or that it has no object or name
      object3d: objectName(show?.object), // the object's button on the 3D shot; '' when the line names none that can be drawn
      ...(blockOf(pkg, blocks, line) ? { block: blockOf(pkg, blocks, line) } : remakeBlockOf(pkg, blocks, line) ? { remakeBlock: remakeBlockOf(pkg, blocks, line) } : {}),
    });
  });
  return { lines: freeze(lines), seconds };
}

/**
 * A 3D line also says whether its saved full-size shot can go into the video (`canApply`, P07 C3): `ready` = shot-apply.js masterReady, which has the 3D lines
 * only and is empty with the switch off. Every other line is returned as it was, so the answer for them (and with the switch off) does not change.
 */
const withApplyReady = (lines, ready) => freeze(lines.map((l) => (Object.hasOwn(ready, l.lineId) ? freeze({ ...l, canApply: ready[l.lineId] }) : l)));

/** { lineId, byLook: { look: estimate } } for every line and every look, from the finished runs only (`samples` = allSamples). */
function estimateRows(lines, samples) {
  return freeze(lines.map((line) => freeze({
    lineId: line.lineId,
    byLook: freeze(Object.fromEntries(LOOK_KEYS.map((look) => [look, estimateLook({ look, shotSeconds: line.end - line.start, samples: samples[look] })]))),
  })));
}

/**
 * Minutes left for the shots not made yet; null (not 0) when the only shots left have no history. One Paper run draws every spoken
 * line, so all the Paper shots together are ONE entry: `paperRun` = the minutes of the whole run, or null when it has no history.
 */
function totalsOf(rows, shots, paperRun) {
  const byLine = new Map(rows.map((r) => [r.lineId, r.byLook]));
  let minutes = 0;
  let known = 0;
  let unknown = 0;
  const count = (value) => {
    if (Number.isFinite(value)) {
      minutes += value;
      known += 1;
    } else {
      unknown += 1;
    }
  };
  const left = shots.filter((s) => s.state !== 'ready');
  if (left.some((s) => s.look === 'riso')) count(paperRun);
  for (const shot of left.filter((s) => s.look !== 'riso')) {
    const estimate = byLine.get(shot.lineId)?.[shot.look];
    if (estimate?.basis !== 'instant') count(estimate?.minutes);
  }
  return freeze({ remainingMinutes: known || !unknown ? minutes : null, unknownShots: unknown });
}

/** The timed lines, the voice, the shots, the queue and the estimates: what does not depend on this PC's checks. */
function boardOf(ctx, contentId, view, pkg, deps, clock = null) {
  const { db, dataDir } = ctx;
  const voice = voiceOf(db, dataDir, contentId, pkg);
  const evidence = pkg ? lineEvidence(db, { contentId, pkg, lines: view.lines }) : new Map();
  const versionNow = currentVersion(db, contentId)?.id ?? null;
  const clipRuns = clipLinesOf(db, { contentId, versionId: versionNow, pkg });
  const ofClips = { clipRuns, made: readyClips(db, { contentId, versionId: versionNow, lineIds: [...clipRuns] }) };
  const { lines, seconds } = timedLines(view, voice, clock, pkg, evidence, shotBlocks(pkg, ctx.settings), modelObjects(ctx.settings?.engineReels), pkg ? linesWithoutPage(db, pkg) : new Set(), ofClips);
  const rows = estimateRows(lines, (deps?.samples ?? allSamples)(db));
  const queue = heavyQueue(db);
  const perLine = (look, lineId) => {
    const minutes = rows.find((r) => r.lineId === lineId)?.byLook[look]?.minutes;
    return minutes > 0 ? minutes : null;
  };
  // Paper drawing is timed per line, and one run draws every spoken line: its minutes are the whole run's.
  const paperRun = (lineId) => {
    const each = perLine('riso', lineId);
    const lineCount = risoLineCount(pkg?.scenes ?? []);
    return each && lineCount ? each * lineCount : null;
  };
  const minutesFor = (look, lineId) => (look === 'riso' ? paperRun(lineId) : perLine(look, lineId));
  const shotLines = lines.map((l, i) => freeze({ lineId: l.lineId, look: l.look, frame: l.frame, textHash: lineHash(view.lines[i].narration), seconds: l.timing.seconds, spoken: l.timing.spoken, block: l.block ?? null }));
  const versionId = versionNow;
  const made = shotsOf(db, { contentId, versionId, lines: shotLines, queue, minutesFor, hasPicture: pictureCheck({ root: previewsRoot(dataDir), contentId, versionId }) });
  const with3d = withThreeDStates(db, made, { contentId, versionId, lines: shotLines, minutesFor, settings: ctx.settings }); // a 3D shot is an engine.reels preview job
  const withClips = withClipStates(db, { contentId, versionId, shots: with3d, pkg }); // an AI clip is a run of ai-clips.js, not a shot.render job
  const withPaper = withRisoStates(db, { contentId, versionId, shots: withClips, minutesFor }); // Paper drawing is the video's one riso run
  const withPicks = withPickStates(db, withPaper, { contentId, lines: shotLines, settings: ctx.settings }); // a shot he chose (a clip from his reels, his own drawing): the last word on its line
  const shots = withEngineRecords(db, withPicks, { contentId, versionId, pkg, lines: shotLines }); // what made each shot (shown in its panel)
  return freeze({ voice, lines: withApplyReady(lines, masterReady(db, contentId, shotLines, ctx.settings)), seconds, queue, shots, estimates: freeze({ lines: rows, totals: totalsOf(rows, shots, paperRun(lines[0]?.lineId)) }) });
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
  const clock = await clockNow({ db: ctx.db, settings: ctx.settings, contentId, soon: true });
  const { view, pkg, versionId, availability, capabilities } = await readEnvironment(ctx, contentId, { canWrite, checks, deps });
  const board = boardOf(ctx, contentId, view, pkg, deps, clock);
  const { voice } = board;
  const clip = clipVoice(pkg);
  return freeze({
    item: itemOf(ctx.db, view, contentId),
    versionId, // sent back by Mix, One look, Make it again and Next: Check: a change is made only on the version the screen showed
    state: screenState(view, pkg),
    madeAs: view.madeAs,
    presenter: pkg?.presenter?.mode ?? 'none', // which way the script is written for (the Make screen puts that way first)
    editable: pkg?.takePlan?.engine === 'lines' && (pkg.takePlan.lines ?? []).some((l) => l.status === 'kept'), // Edit has his own takes to cut
    canWrite: view.canWrite,
    shotPromotion: ctx.settings?.engineReels?.shotPromotion === true, // the switch for saving a full-size 3D shot (default off): the screen shows its buttons only when on
    seconds: board.seconds,
    unplanned: view.unplanned,
    pickId: undoablePick(ctx, contentId),
    lines: board.lines,
    looks: freeze(view.looks.map((l) => freeze({ ...l }))),
    availability,
    capabilities,
    estimates: board.estimates,
    shots: board.shots,
    voice: freeze({ assetId: voice.assetId, matches: voice.matches, measured: voice.measured, audioUrl: voice.audioUrl, ...(voice.own ? { own: true, ...(voice.readFrom ? { readFrom: voice.readFrom } : {}) } : {}), ...(clip ? { clip } : {}) }),
    queue: queueCounts(board.queue),
  });
}
