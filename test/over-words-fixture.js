// "Show something real over the words" (insert look `file`): a made-up video of the takes tk_a and tk_b, with made-up files
// of this video, of the library and of another video. No picture is read here; the render tests make real ones.
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { newId, nowIso } from '../src/core/util.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { baseProject, takeWords } from './edit-diff-helpers.js';

export const GEOMETRY = { engine: 'lines', speed: 1, shifts: { tk_a: 0 }, segments: [{ takeId: 'tk_a', in: 0, out: 24, f0: 0, f1: 720, frames: 720, wordsIn: 0, wordsOut: 24 }] };

/** A row of the assets table; `onDisk: false` = its file is gone. Ids start with ast_ (Your files looks for that). */
export function addFile(db, contentId, id, kind, { seconds = null, meta = {}, onDisk = true, file = path.join(paths.uploads, `${id}.bin`), origin = 'user_upload', rights = 'owned', license = '', attribution = '', sha = `sha-${id}`, name = `${id}.bin` } = {}) {
  if (onDisk) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `made-up file ${id}`);
  }
  db.run(
    'INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution, usage_rights, content_id, created_at, meta_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    id, kind, file, name, sha, origin, license, attribution, rights, contentId, nowIso(), JSON.stringify({ ...(seconds === null ? {} : { durationS: seconds }), ...meta }),
  );
  return id;
}

/** The part of an insert that names his file. */
export const over = (assetId, extra = {}) => ({ assetId, start: 0, place: 'full', ...extra });
/** One insert of a package, as `insert.set` stores it (the take has a word every half second, each 0.4 s long). */
export const overInsert = (fromWord, toWord, file, extra = {}) => ({ takeId: 'tk_a', fromWord, toWord, from: fromWord / 2, to: toWord / 2 + 0.4, look: 'file', by: 'owner', file, ...extra });
export const setOver = (fromWord, toWord, file, extra = {}) => ({ type: 'insert.set', takeId: 'tk_a', fromWord, toWord, look: 'file', file, ...extra });

/**
 * A video with takes tk_a and tk_b (24 s each, two words a second) and these files: ast_clip (10 s, of this video),
 * ast_short (1.5 s), ast_wide (a screen recording, 30 s, library), ast_pic (library picture), ast_other (another video's),
 * ast_gone (its file is not on the disk), ast_music (the song of the video).
 */
export function overWorld({ inserts = [], layout = 'face', scenes = {}, lines = {}, wordCuts = null, geometry = true, production = {}, change = (pkg) => pkg } = {}) {
  const db = freshDb('over-words');
  const settings = settingsFor(db, { production });
  const item = createContentItem(db, { title: 'Made-up video', series: 'ai-in-30', pillar: 'tutorial' });
  const other = createContentItem(db, { title: 'Another made-up video', series: 'ai-in-30', pillar: 'tutorial' });
  addFile(db, item.id, 'ast_joined', 'presenter_video', { meta: { joinedFrom: geometry ? GEOMETRY : { engine: 'lines', tight: true } } });
  for (const id of ['tk_a', 'tk_b']) addFile(db, item.id, id, 'take_video', { meta: { takeLook: { seconds: 24 }, transcript: { source: 'fixture', method: 'manual', clock: 'file', words: takeWords(48) } } });
  addFile(db, item.id, 'ast_clip', 'screen_recording', { seconds: 10 });
  addFile(db, item.id, 'ast_short', 'screen_recording', { seconds: 1.5 });
  addFile(db, null, 'ast_wide', 'screen_recording', { seconds: 30 });
  addFile(db, null, 'ast_pic', 'screenshot');
  addFile(db, other.id, 'ast_other', 'screenshot');
  addFile(db, null, 'ast_gone', 'screenshot', { onDisk: false });
  addFile(db, null, 'ast_music', 'music', { seconds: 60 }); // the song the package names
  const base = baseProject().package;
  const takePlan = { ...base.takePlan, lines: base.takePlan.lines.map((l) => ({ ...l, ...(lines[l.id] ?? {}) })), ...(wordCuts ? { wordCuts } : {}) };
  const pkg = change({
    ...base,
    presenter: { ...base.presenter, layout },
    takePlan,
    scenes: base.scenes.map((s) => ({ ...s, ...(scenes[s.id] ?? {}) })),
    ...(inserts.length ? { editSettings: { ...base.editSettings, inserts } } : {}),
  });
  addVersion(db, item.id, pkg, { createdBy: 'test' });
  const version = currentVersion(db, item.id);
  return { db, settings, item, other, version, pkg: version.package, now: () => currentVersion(db, item.id) };
}

/** A finished render of `version`, filed with these timings. */
export function fileRender(w, timings, { status = 'succeeded', versionId = w.now().id, at = nowIso(), fingerprint = null } = {}) {
  const id = newId('rnd');
  w.db.run(
    "INSERT INTO renders (id, content_id, version_id, fingerprint, status, dir, video_path, duration_s, timings_json, created_at) VALUES (?, ?, ?, ?, ?, 'd', 'v.mp4', 24, ?, ?)",
    id, w.item.id, versionId, fingerprint, status, JSON.stringify(timings), at,
  );
  return id;
}
