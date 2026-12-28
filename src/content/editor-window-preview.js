// Editor 2c, "Preview this section": a few seconds of a recording made from his takes, by output time, without a full
// render. The draft is planned exactly as the join plans it (planStoryJoin), the window is cut from that plan
// (src/edit/window.js), only its parts are joined from the ORIGINAL take files (never the light copies), and the
// render draws it from a mini package (the points in the window, said only as far as its lines) with the window clip
// handed in directly (renderContent's presenterOverride; no asset row). One preview is kept per video
// (editor-window-store.js): the same window again is answered from it, and a failed one leaves the last good one.
import { footageState } from '../media/footage-effects.js';
import { ENGINE_VERSION } from '../footage-fx/index.js';
import fs from 'node:fs';
import path from 'node:path';
import { currentVersion } from './store.js';
import { getEditorDraft } from './edit-drafts.js';
import { withHisTakes } from './editor-source.js';
import { openingSeconds } from './editor-plan.js';
import { withPauseRule } from './pause-rule.js';
import { withoutEmptyPoints } from './empty-points.js';
import { isRecordingOrigin } from './recording-origin.js';
import { LINES_ENGINE, planStoryJoin, storedGeometry } from './story-plan.js';
import { takesOf } from './takes-job.js';
import { rangeSettings } from './editor-range-preview.js';
import { keepPreview, readKept, rememberRequest } from './editor-window-store.js';
import { joinTakes, matchFor } from '../media/assemble.js';
import { joinPart } from '../edit/speed-ranges.js';
import { PREVIEW, previewSettings, coldOpenPlays, renderContent, sceneLayouts, titleMost } from '../media/render.js';
import { placing } from '../media/his-place.js';
import { insertDrawState } from '../media/insert-overlay.js';
import { fileInserts } from './edit-inserts.js';
import { overRuns, overState, playedBy, slideOf } from '../media/over-draw.js';
import { standsAs } from '../../public/v5/features/edit/over.shape.js';
import { parseTranscript, savedTranscript } from '../media/transcript.js';
import { TRANSCRIPT_CLOCK } from '../cloud/asr-kaggle.js';
import { FPS } from '../edit/cut.js';
import { sentences } from '../edit/lines.js';
import { chosenWindow, sliceEdit, sliceSegments, windowOf } from '../edit/window.js';
import { insertSpans } from '../edit/insert-spans.js';
import { assertDiskSpace } from '../ops/prune.js';
import { paths } from '../config.js';
import { insideDir } from '../core/safe-paths.js';
import { AppError, conflict } from '../core/errors.js';
import { canonicalJson, nowIso, sha256 } from '../core/util.js';
import { markedLines } from './caption-words.js';

// Change this when what a section preview shows changes, so an older kept preview is not answered for it.
export const WINDOW_PREVIEW_VERSION = 4; // 4: a file above him comes in and goes as in the finished video, and no green stripes over him (wall-above.js)
// Change this when what a section preview does with editor cards changes (which inserts it keeps, where they land); a preview made with cards is then made again.
export const WINDOW_CARDS_VERSION = 1;
const WINDOW_ASSET_ID = 'ast_window_preview';
const r3 = (x) => Math.round(x * 1000) / 1000;

/** The settings a section key hashes: never the switches `editorCards` (told by `cardsV` alone), `footageEffects` and `footageHim` (told by `footageV` alone), so their defaults move no saved key. */
export function keySettings(settings) {
  return withoutChipOff(withoutSwitches(settings));
}

function withoutSwitches(settings) {
  if (!settings?.production || !['editorCards', 'footageEffects', 'footageHim'].some((k) => Object.hasOwn(settings.production, k))) return settings;
  const { editorCards: _cards, footageEffects: _effects, footageHim: _him, ...production } = settings.production;
  return { ...settings, production };
}

/** The video chip is in the key only when it is asked for, so that its default moves no saved key either. */
function withoutChipOff(settings) {
  if (!settings?.hardware || settings.hardware.encoder === 'auto') return settings;
  const { encoder: _encoder, ...hardware } = settings.hardware;
  return { ...settings, hardware };
}

/** In a section key only when the section has effects to draw: the engine that draws them. */
const footageKey = (settings, pkg) => (footageState(settings, pkg) ? { footageV: ENGINE_VERSION } : {});

/** In a section key only when his files stand over his words in it. */
const overKey = (over) => (over ? { over } : {});
/** His own recording: never a section kept from before its title and pop-ups changed (render.js fingerprintFixes ownLook). */
const ownLook = (pkg) => (isRecordingOrigin(pkg) ? { ownLook: 1 } : {});
/** For a section of his recording that shows some of the title after the clip that opens the video: how long that clip lasts (render.js titleIn). */
const clipBefore = (db, settings, pkg, { mini, openedAt, plan }) => {
  const seconds = isRecordingOrigin(pkg) && mini.scenes[0]?.id === pkg.scenes[0]?.id ? openingSeconds(db, settings, pkg, plan) : 0;
  return seconds > 0 && openedAt < seconds + titleMost(pkg) ? { coldOpen: seconds } : {};
};

/** The draft he has open (`rev`) as { pkg: the package its video is made of, nameOf: what a sentence of the draft is called in it }, when it is a recording made from takes; else a 409. */
function recordingDraft(db, contentId, rev) {
  const version = currentVersion(db, contentId);
  if (!version) throw conflict('There is no script to preview yet', 'Write or make the script first.');
  const draft = getEditorDraft(db, contentId);
  if (draft.rev !== rev) throw conflict('This draft changed in another window', 'Reload the draft, then preview the section again.');
  // A draft made on an older version shows the video as it was: the editor only lets him reset it, so no preview either.
  if (draft.stale) throw conflict('A newer saved version is available', 'Reset the draft to the new version, then preview the section.');
  const pkg = withHisTakes(withPauseRule(db, withoutEmptyPoints(draft.project.package), version));
  if (pkg.presenter?.mode !== 'camera' || pkg.takePlan?.engine !== LINES_ENGINE) {
    throw conflict('Preview this section works on a recording made from your takes', 'Record your takes and join them in AI Edit first.');
  }
  // A point he cut all of is not in the video, and its sentences are called after another one (empty-points.js); every sentence keeps its place in the list.
  const nameOf = new Map((draft.project.package.takePlan.lines ?? []).map((l, i) => [l.id, pkg.takePlan.lines[i].id]));
  return { pkg, nameOf };
}

/** A start hint taken to 0.1 s: scrubbing across one spot is one request. */
export const roundFrom = (from) => Math.round(from * 10) / 10;

/**
 * The checked request { pkg, takeRows, place, requestKey }: `place` is what he chose, { line, until } (edit/window.js
 * chosenWindow), or a second { from } taken to 0.1 s; requestKey is the same for the same
 * draft, takes, settings and request (no file is read, so the route can answer a kept preview at once). `cards`: this
 * section draws editor cards (switch on, a drawable insert, a version that may still change; the same gate as the master).
 * `over`: it draws his own files over his words (over-draw.js), as the draft has them; null when the draft has none.
 */
export function windowRequest(db, settings, contentId, { rev, from, line, until, length }) {
  const { pkg, nameOf } = recordingDraft(db, contentId, rev);
  if (line && !nameOf.has(line)) throw conflict('This sentence is not in your edit', 'Reload the page, then preview the section again.');
  const rows = takesOf(db, contentId);
  if (!rows.length) throw conflict('This video has no takes to preview', 'Add your takes in AI Edit first.');
  const takeRows = Object.fromEntries(rows.map((t) => [t.id, t]));
  const takes = rows.map((t) => ({ id: t.id, path: t.path, sha256: t.sha256, meta: t.meta_json }));
  const place = line ? { line: nameOf.get(line), ...(until ? { until } : {}) } : { from: roundFrom(from) };
  const version = currentVersion(db, contentId);
  const cards = insertDrawState({ db, settings, version, pkg, clip: null }) !== null;
  const over = overState({ db, version, pkg, draft: true });
  // With word cuts: never the preview kept before the captions left cut words out. Without them the key is as it was.
  const requestKey = sha256(canonicalJson({ v: WINDOW_PREVIEW_VERSION, ...place, length, pkg, takes, settings: keySettings(settings), ...(pkg.takePlan?.wordCuts?.length ? { cutWords: 1 } : {}), ...ownLook(pkg), ...(isRecordingOrigin(pkg) && coldOpenPlays(db, settings, pkg) ? { clipBefore: 1 } : {}), ...(cards ? { cardsV: WINDOW_CARDS_VERSION } : {}), ...overKey(over), ...footageKey(settings, pkg) }));
  return { pkg, takeRows, place, requestKey, cards, over };
}

/**
 * What this preview shows differently from the full render: a window opening inside a point the full video does not
 * show full face (the render always opens on his face). Exactly the full render otherwise.
 */
function approximations(db, settings, pkg, mini) {
  const first = pkg.scenes.findIndex((s) => s.id === mini.pkg.scenes[0]?.id);
  return first > 0 && sceneLayouts(db, settings, pkg)[first] !== 'face' ? ['layout of the first point'] : [];
}

/** The line's place in its point (line ids are "<point>:<k>", k from 1). */
const lineIndex = (id) => Number(String(id).split(':').pop()) - 1;

/** Where each point after the first starts, on the window clock; null when the plan's markers cannot be matched. */
function windowMarkers(pkg, ids, edit, t0) {
  if (!edit || edit.markers.length !== pkg.scenes.length - 1) return null;
  const at = ids.slice(1).map((id) => r3(edit.markers[pkg.scenes.findIndex((s) => s.id === id) - 1] - t0));
  return at.every((m) => Number.isFinite(m) && m > 0) ? at : null;
}

/**
 * The package the render draws the window from: { pkg, lines, markers }. The points in the window, each said only as
 * far as its lines in it (line ids renumbered to the trimmed text, which the captions read), and where each starts.
 * `cards` (null: the package is handed over exactly as it is): { geometry } of the window clip; only the inserts that land
 * inside the window are kept, none without geometry (nothing can be placed). Its `played(insert)`: how many frames of his
 * file have played before the window, so that a clip which began earlier goes on in it, and how many it has in all.
 */
export function miniPackage(pkg, part, { edit = null, t0 = 0, cards = null } = {}) {
  const ids = [...new Set(part.lines.map((l) => l.sceneId))];
  const renamed = new Map();
  const scenes = ids.map((id) => {
    const scene = pkg.scenes.find((s) => s.id === id);
    if (!scene) throw conflict('The draft changed while the section was planned', 'Preview the section again.');
    const said = sentences(scene.narration);
    const kept = part.lines.filter((l) => l.sceneId === id);
    kept.forEach((l, j) => renamed.set(l.id, `${id}:${j + 1}`));
    return { ...scene, narration: kept.map((l) => said[lineIndex(l.id)]).filter(Boolean).join(' ') };
  });
  const lines = part.lines.map((l) => ({ ...l, id: renamed.get(l.id) }));
  return { pkg: { ...(cards ? withInsertsInside(pkg, cards) : pkg), scenes }, lines, markers: windowMarkers(pkg, ids, edit, t0) };
}

/**
 * The package with only the inserts that land in the window. None landing leaves the `inserts` key out (the schema wants at
 * least one), and an editSettings left empty is dropped, as clearing the last insert does (edit-inserts.js).
 */
function withInsertsInside(pkg, { geometry, played = () => ({ before: 0 }) }) {
  const { inserts: _all, ...others } = pkg.editSettings ?? {};
  const inserts = insertsInside(pkg, geometry).map((insert) => (insert.file ? goingOn(insert, played(insert), playedBy(geometry, insert)) : insert));
  const editSettings = inserts.length ? { ...others, inserts } : others;
  const { editSettings: _was, ...bare } = pkg;
  return Object.keys(editSettings).length ? { ...bare, editSettings } : bare;
}

/** An insert whose file has played `before` frames already starts that much later. One that leaves him in the picture is told these and how many it has in `all` when the window shows only a part of them: a tall picture moves by that (over-piece.js). */
const goingOn = (insert, { before, all }, here) => (before > 0 || all > here ? {
  ...insert,
  file: { ...insert.file, start: r3(insert.file.start + before / FPS), ...(insert.file.place !== 'full' ? { of: all, before } : {}) },
} : insert);

/** The package's inserts that map to a piece of the window (the mapper of the master draw, on the window's geometry), in their order. */
function insertsInside(pkg, geometry) {
  const inserts = pkg.editSettings?.inserts ?? [];
  if (!geometry) return [];
  const spans = insertSpans(geometry, inserts);
  const landed = new Set(spans.filter((span) => !span.dropped).map((span) => span.key));
  return inserts.filter((insert) => landed.has(`${insert.takeId}:${insert.fromWord}`));
}

/**
 * The plan's cut geometry for the window's frames { f0, f1 }, on the window's clock (it starts at frame 0): the same parts
 * as `part.segments` (the same trim), each kept-word core held inside its trimmed part. Null for a plan without geometry.
 */
export function windowGeometry(geometry, win) {
  if (!geometry) return null;
  const hold = (t, s) => Math.min(s.out, Math.max(s.in, t));
  const segments = sliceSegments(geometry.segments, win.f0, win.f1, geometry.speed ?? 1).map((s) => ({ ...s, wordsIn: hold(s.wordsIn, s), wordsOut: hold(s.wordsOut, s) }));
  return { segments, speed: geometry.speed ?? 1, shifts: geometry.shifts };
}

/** Seconds of the opening point gone where this section starts (0 in a later point): the title behind his head then shows only as long as in the full video. */
export const openingGone = (pkg, mini, win) => (mini.scenes[0]?.id === pkg.scenes[0]?.id ? r3(win.f0 / FPS) : 0);

/** The window clip as the render reads a camera clip joined line by line: its words, point starts, join and cut geometry. */
function windowAsset(part, mini, file, geometry = null) {
  const words = part.words.filter((w) => w.text.trim()).map((w) => ({ text: w.text.slice(0, 40), start: w.start, end: w.end }));
  const transcript = parseTranscript({ source: 'a section of the joined takes', method: 'asr', clock: TRANSCRIPT_CLOCK, words }, { duration: part.seconds + 0.5 });
  const meta = {
    transcript,
    ...(mini.markers ? { markers: mini.markers } : {}),
    joinedFrom: {
      engine: LINES_ENGINE, tight: true, speed: part.speed,
      segments: part.segments.map((s, k) => ({ sceneId: s.sceneId, lineId: s.lineId, takeId: s.takeId, in: s.in, out: s.out, frames: s.frames, ...(s.speed ? { speed: s.speed } : {}), ...(geometry ? storedGeometry(geometry.segments[k]) : {}) })),
      ...(geometry ? { shifts: geometry.shifts } : {}),
      cuts: part.cuts, lines: mini.lines,
    },
  };
  return { id: WINDOW_ASSET_ID, kind: 'presenter_video', path: file, original_name: 'section preview.mp4', origin: 'user_upload', license: '', attribution: '', usage_rights: 'owned', voice_consent: 1, privacy_checked: 1, meta_json: JSON.stringify(meta) };
}

/**
 * What the window shows, hashed: its frames, parts (with each take's file hash), words, lines, package and settings,
 * what the colour and loudness match is measured from (every part of the whole join, the takes' levels), and his `place`:
 * it hangs on the whole video (a title the section does not show moves him all the same).
 */
function windowKey({ win, part, mini, edit, takeRows, settings, cards, over, around, place, opens }) {
  const take = (id) => ({ path: takeRows[id]?.path, sha256: takeRows[id]?.sha256, lufs: takeRows[id]?.meta?.takeLook?.lufs ?? null });
  const segments = part.segments.map((s) => ({ ...s, take: take(s.takeId) }));
  const whole = edit.segments.map((s) => ({ takeId: s.takeId, in: s.in, out: s.out, frames: s.frames, take: take(s.takeId) }));
  return sha256(canonicalJson({ v: WINDOW_PREVIEW_VERSION, frames: [win.f0, win.f1], segments, whole, speed: part.speed, words: part.words, lines: mini.lines, markers: mini.markers, pkg: mini.pkg, place, settings: keySettings(settings), preview: PREVIEW, ...(cards ? { cardsV: WINDOW_CARDS_VERSION } : {}), ...overKey(over), ...(around ? { around } : {}), ...footageKey(settings, mini.pkg), ...ownLook(mini.pkg), ...opens }));
}

/** A render row of this content made by this preview: its folder (only when it is ours) and the row go. */
function dropRender(db, contentId, row) {
  const own = row.dir && path.resolve(row.dir) === path.resolve(path.join(paths.media, contentId, row.id));
  if (own && insideDir(paths.media, path.join(row.dir, 'x'))) fs.rmSync(row.dir, { recursive: true, force: true });
  db.run('DELETE FROM renders WHERE id = ?', row.id);
}

/**
 * Render rows a failed preview left (started at or after `since`; jobs run one at a time). A render that finished
 * before the preview failed is one of them: left as 'range_preview', the scene-range preview would serve it.
 */
const leftRows = (db, contentId, since) => db.all("SELECT id, dir FROM renders WHERE content_id = ? AND status IN ('range_previewing', 'range_preview_failed', 'range_preview') AND created_at >= ?", contentId, since);

/** Join the window from the original takes into `out` and render it; returns the finished file (moved into `work`). */
async function makeWindow({ db, secrets, settings, contentId, takeRows, edit, whole, part, mini, openedAt, opens, startsAt, around, geometry, work, deps, log }) {
  const out = path.join(work, 'window.mp4');
  const onFiles = (segs) => segs.map((s) => joinPart(takeRows[s.takeId].path, s));
  const levels = Object.fromEntries(Object.values(takeRows).map((t) => [t.path, t.meta?.takeLook?.lufs ?? null]));
  // Colour and loudness nudged as in the whole join (its main take), not as the window's own parts would pick.
  const match = await deps.match({ segments: onFiles(edit.segments), levels });
  await deps.join({ segments: onFiles(part.segments), out, preset: previewSettings(settings).hardware.x264Preset, levels, speed: part.speed, match, log });
  const result = await deps.render({
    db, secrets, settings: rangeSettings(settings), contentId, log, force: true, preview: true,
    sceneRange: { from: 0, to: mini.pkg.scenes.length - 1, whole, ...(openedAt > 0 ? { openedAt } : {}), ...opens, ...(startsAt === null ? {} : { startsAt }), ...(around ? { around } : {}) }, packageHint: mini.pkg, presenterOverride: windowAsset(part, mini, out, geometry),
  });
  const row = db.get('SELECT id, dir, video_path FROM renders WHERE id = ?', result?.renderId ?? null);
  if (!row?.video_path || !fs.existsSync(row.video_path)) throw new AppError('render_failed', 'The section preview made no video', { status: 500 });
  const file = path.join(work, 'final.mp4');
  fs.renameSync(row.video_path, file);
  dropRender(db, contentId, row);
  return file;
}

/** The kept preview as answered: { url, from, to, seconds, key, approximate }. */
const shown = (kept) => ({ url: kept.url, from: kept.from, to: kept.to, seconds: kept.seconds, key: kept.key, approximate: kept.approximate });
const answer = (kept, reused) => ({ kind: 'window-preview', ...shown(kept), reused });

/**
 * The kept section preview { url, from, to, seconds, key, approximate }, or null. `approximate`: what it may show
 * differently from the full render (e.g. 'layout of the first point'); empty when it matches.
 */
export function latestWindowPreview(contentId) {
  const kept = readKept(contentId);
  return kept ? shown(kept) : null;
}

/**
 * Job 'editor.window-preview': `length` s (5-10) of the draft's joined clip from what he chose (windowRequest), at preview size.
 * Returns { kind: 'window-preview', url, from, to, seconds, key, approximate, reused }. deps: { plan, match, join,
 * render } for the tests.
 */
export async function renderEditorWindowPreview({ db, secrets, settings, contentId, rev, length = 8, log = () => {}, deps = {}, ...chosen }) {
  const use = { plan: planStoryJoin, match: matchFor, join: joinTakes, render: renderContent, ...deps };
  const { pkg, takeRows, place, requestKey, cards, over } = windowRequest(db, settings, contentId, { ...chosen, rev, length });
  const { edit, geometry } = await use.plan({ db, settings, pkg, takeRows, transcriptOf: savedTranscript, log });
  const at = place.line ? chosenWindow(edit, pkg.takePlan.lines.map((l) => l.id), { ...place, length }) : { ...place, length };
  const win = windowOf(edit, at.from, at.length);
  const part = sliceEdit(edit, win);
  const onWindow = windowGeometry(geometry, win);
  // what he wants on screen is worked out on the plan's own line ids, before they are renumbered
  const lines = markedLines(db, pkg, { lines: part.lines, segments: edit.segments, shifts: geometry?.shifts ?? {} });
  const mini = miniPackage(pkg, { ...part, lines }, { edit, t0: win.f0 / FPS, cards: cards || over ? { geometry: onWindow, played: (insert) => ({ before: playedBy(geometry, insert, win.f0), all: playedBy(geometry, insert) }) } : null });
  const openedAt = openingGone(pkg, mini.pkg, win);
  const opens = clipBefore(db, settings, pkg, { mini: mini.pkg, openedAt, plan: { edit, geometry } });
  const { above, head } = placing({ db, settings, version: currentVersion(db, contentId), pkg });
  // the whole video a file above him comes in and goes in (over-draw.js slideOf)
  const around = over && geometry ? { startsAt: win.f0, total: edit.segments.reduce((n, s) => n + s.frames, 0), runs: overRuns(geometry, fileInserts(pkg)).runs.map(({ from, to }) => ({ from, to })) } : null;
  // of the files outside the section only what they change in it
  const slides = around && overRuns(onWindow, fileInserts(mini.pkg)).runs.filter((run) => standsAs(run.insert.file.place, head !== null) === 'above').map((run) => slideOf(run, around));
  const key = windowKey({ win, part, mini, edit, takeRows, settings, cards, over, around: slides, place: { above, head }, opens });
  const kept = readKept(contentId);
  if (kept?.key === key) {
    rememberRequest(contentId, requestKey);
    log(`section ${win.start}-${win.end} s: the same as the last preview, kept`);
    return answer(kept, true);
  }
  assertDiskSpace(paths.data);
  fs.mkdirSync(paths.tmp, { recursive: true });
  const work = fs.mkdtempSync(path.join(paths.tmp, 'window-preview-'));
  const since = nowIso();
  try {
    const file = await makeWindow({ db, secrets, settings, contentId, takeRows, edit, whole: pkg, part, mini, openedAt, opens, startsAt: over ? win.f0 / FPS : null, around, geometry: onWindow, work, deps: use, log });
    const approximate = approximations(db, settings, pkg, mini);
    log(`section ${win.start}-${win.end} s (${part.segments.length} part(s)) made${approximate.length ? `; may differ from the full render: ${approximate.join(', ')}` : ''}`);
    return answer(keepPreview(contentId, { key, requestKey, from: win.start, to: win.end, seconds: win.seconds, approximate, file }), false);
  } catch (err) {
    for (const row of leftRows(db, contentId, since)) dropRender(db, contentId, row);
    throw err;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}
