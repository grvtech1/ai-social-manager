// Editor 2c, "Preview this section": a few seconds of a recording made from his takes, by output time, without a full
// render. The draft is planned exactly as the join plans it (planStoryJoin), the window is cut from that plan
// (src/edit/window.js), only its parts are joined from the ORIGINAL take files (never the light copies), and the
// render draws it from a mini package (the points in the window, said only as far as its lines) with the window clip
// handed in directly (renderContent's presenterOverride; no asset row). One preview is kept per video
// (editor-window-store.js): the same window again is answered from it, and a failed one leaves the last good one.
import fs from 'node:fs';
import path from 'node:path';
import { currentVersion } from './store.js';
import { getEditorDraft } from './edit-drafts.js';
import { LINES_ENGINE, planStoryJoin } from './story-plan.js';
import { takesOf } from './takes-job.js';
import { rangeSettings } from './editor-range-preview.js';
import { keepPreview, readKept, rememberRequest } from './editor-window-store.js';
import { joinTakes } from '../media/assemble.js';
import { PREVIEW, previewSettings, renderContent } from '../media/render.js';
import { parseTranscript, savedTranscript } from '../media/transcript.js';
import { TRANSCRIPT_CLOCK } from '../cloud/asr-kaggle.js';
import { FPS } from '../edit/cut.js';
import { sentences } from '../edit/lines.js';
import { sliceEdit, windowOf } from '../edit/window.js';
import { assertDiskSpace } from '../ops/prune.js';
import { paths } from '../config.js';
import { insideDir } from '../core/safe-paths.js';
import { AppError, conflict } from '../core/errors.js';
import { canonicalJson, nowIso, sha256 } from '../core/util.js';

// Change this when what a section preview shows changes, so an older kept preview is not answered for it.
export const WINDOW_PREVIEW_VERSION = 1;
const WINDOW_ASSET_ID = 'ast_window_preview';
const r3 = (x) => Math.round(x * 1000) / 1000;

/** The draft package he has open (`rev`), when it is a recording made from takes; else a 409. */
function recordingDraft(db, contentId, rev) {
  if (!currentVersion(db, contentId)) throw conflict('There is no script to preview yet', 'Write or make the script first.');
  const draft = getEditorDraft(db, contentId);
  if (draft.rev !== rev) throw conflict('This draft changed in another window', 'Reload the draft, then preview the section again.');
  const pkg = draft.project.package;
  if (pkg.presenter?.mode !== 'camera' || pkg.takePlan?.engine !== LINES_ENGINE) {
    throw conflict('Preview this section works on a recording made from your takes', 'Record your takes and join them in AI Edit first.');
  }
  return pkg;
}

/**
 * The checked request { pkg, takeRows, requestKey }: requestKey is the same for the same draft, takes, settings and
 * request (no file is read, so the route can answer a kept preview at once).
 */
export function windowRequest(db, settings, contentId, { rev, from, length }) {
  const pkg = recordingDraft(db, contentId, rev);
  const rows = takesOf(db, contentId);
  if (!rows.length) throw conflict('This video has no takes to preview', 'Add your takes in AI Edit first.');
  const takeRows = Object.fromEntries(rows.map((t) => [t.id, t]));
  const takes = rows.map((t) => ({ id: t.id, path: t.path, sha256: t.sha256, meta: t.meta_json }));
  const requestKey = sha256(canonicalJson({ v: WINDOW_PREVIEW_VERSION, from, length, pkg, takes, settings }));
  return { pkg, takeRows, requestKey };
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
 */
export function miniPackage(pkg, part, { edit = null, t0 = 0 } = {}) {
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
  return { pkg: { ...pkg, scenes }, lines, markers: windowMarkers(pkg, ids, edit, t0) };
}

/** The window clip as the render reads a camera clip joined line by line: its words, point starts and join. */
function windowAsset(part, mini, file) {
  const words = part.words.filter((w) => w.text.trim()).map((w) => ({ text: w.text.slice(0, 40), start: w.start, end: w.end }));
  const transcript = parseTranscript({ source: 'a section of the joined takes', method: 'asr', clock: TRANSCRIPT_CLOCK, words }, { duration: part.seconds + 0.5 });
  const meta = {
    transcript,
    ...(mini.markers ? { markers: mini.markers } : {}),
    joinedFrom: {
      engine: LINES_ENGINE, tight: true, speed: part.speed,
      segments: part.segments.map((s) => ({ sceneId: s.sceneId, lineId: s.lineId, takeId: s.takeId, in: s.in, out: s.out, frames: s.frames })),
      cuts: part.cuts, lines: mini.lines,
    },
  };
  return { id: WINDOW_ASSET_ID, kind: 'presenter_video', path: file, original_name: 'section preview.mp4', origin: 'user_upload', license: '', attribution: '', usage_rights: 'owned', voice_consent: 1, privacy_checked: 1, meta_json: JSON.stringify(meta) };
}

/** What the window shows, hashed: its frames, parts (with each take's file hash), words, lines, package and settings. */
function windowKey({ win, part, mini, takeRows, settings }) {
  const segments = part.segments.map((s) => ({ ...s, take: { path: takeRows[s.takeId]?.path, sha256: takeRows[s.takeId]?.sha256 } }));
  return sha256(canonicalJson({ v: WINDOW_PREVIEW_VERSION, frames: [win.f0, win.f1], segments, speed: part.speed, words: part.words, lines: mini.lines, markers: mini.markers, pkg: mini.pkg, settings, preview: PREVIEW }));
}

/** A render row of this content made by this preview: its folder (only when it is ours) and the row go. */
function dropRender(db, contentId, row) {
  const own = row.dir && path.resolve(row.dir) === path.resolve(path.join(paths.media, contentId, row.id));
  if (own && insideDir(paths.media, path.join(row.dir, 'x'))) fs.rmSync(row.dir, { recursive: true, force: true });
  db.run('DELETE FROM renders WHERE id = ?', row.id);
}

/** Render rows a failed preview left (started at or after `since`). */
const leftRows = (db, contentId, since) => db.all("SELECT id, dir FROM renders WHERE content_id = ? AND status IN ('range_previewing', 'range_preview_failed') AND created_at >= ?", contentId, since);

/** Join the window from the original takes into `out` and render it; returns the finished file (moved into `work`). */
async function makeWindow({ db, secrets, settings, contentId, takeRows, part, mini, work, deps, log }) {
  const out = path.join(work, 'window.mp4');
  const segments = part.segments.map((s) => ({ file: takeRows[s.takeId].path, in: s.in, out: s.out, f0: s.f0, f1: s.f1, frames: s.frames }));
  const levels = Object.fromEntries(Object.values(takeRows).map((t) => [t.path, t.meta?.takeLook?.lufs ?? null]));
  await deps.join({ segments, out, preset: previewSettings(settings).hardware.x264Preset, levels, speed: part.speed, log });
  const result = await deps.render({
    db, secrets, settings: rangeSettings(settings), contentId, log, force: true, preview: true,
    sceneRange: { from: 0, to: mini.pkg.scenes.length - 1 }, packageHint: mini.pkg, presenterOverride: windowAsset(part, mini, out),
  });
  const row = db.get('SELECT id, dir, video_path FROM renders WHERE id = ?', result?.renderId ?? null);
  if (!row?.video_path || !fs.existsSync(row.video_path)) throw new AppError('render_failed', 'The section preview made no video', { status: 500 });
  const file = path.join(work, 'final.mp4');
  fs.renameSync(row.video_path, file);
  dropRender(db, contentId, row);
  return file;
}

const answer = (kept, reused) => ({ kind: 'window-preview', url: kept.url, from: kept.from, to: kept.to, seconds: kept.seconds, key: kept.key, reused });

/** The kept section preview { url, from, to, seconds, key }, or null. */
export function latestWindowPreview(contentId) {
  const kept = readKept(contentId);
  return kept ? { url: kept.url, from: kept.from, to: kept.to, seconds: kept.seconds, key: kept.key } : null;
}

/**
 * Job 'editor.window-preview': `length` s (5-10) of the draft's joined clip from output time `from`, at preview size.
 * Returns { kind: 'window-preview', url, from, to, seconds, key, reused }. deps: { plan, join, render } for the tests.
 */
export async function renderEditorWindowPreview({ db, secrets, settings, contentId, rev, from, length = 8, log = () => {}, deps = {} }) {
  const use = { plan: planStoryJoin, join: joinTakes, render: renderContent, ...deps };
  const { pkg, takeRows, requestKey } = windowRequest(db, settings, contentId, { rev, from, length });
  const { edit } = await use.plan({ db, settings, pkg, takeRows, transcriptOf: savedTranscript, log });
  const win = windowOf(edit, from, length);
  const part = sliceEdit(edit, win);
  const mini = miniPackage(pkg, part, { edit, t0: win.f0 / FPS });
  const key = windowKey({ win, part, mini, takeRows, settings });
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
    const file = await makeWindow({ db, secrets, settings, contentId, takeRows, part, mini, work, deps: use, log });
    log(`section ${win.start}-${win.end} s (${part.segments.length} part(s)) made`);
    return answer(keepPreview(contentId, { key, requestKey, from: win.start, to: win.end, seconds: win.seconds, file }), false);
  } catch (err) {
    for (const row of leftRows(db, contentId, since)) dropRender(db, contentId, row);
    throw err;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}
