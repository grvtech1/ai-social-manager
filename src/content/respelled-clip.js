// A word he only spelled right changes nothing that is heard or cut: the clip joined from his takes goes on with the new version. The
// new version gets a row of its own (the older version keeps its clip and its words), the file is a hard link, so it takes no space.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { newId, nowIso, parseJson } from '../core/util.js';
import { editorSourcePackage } from './editor-source.js';
import { pauseRuleOf } from './pause-rule.js';
import { LINES_ENGINE } from './story-plan.js';

const MAX_TEXT = 400; // of one sentence (src/edit/plan.js)

/** The clip's notes with its sentences as the plan writes them now; its words stay as heard, as a join leaves them too. */
function respelled(meta, plan, pauseRule) {
  const { editorVersionId: _version, joinedFrom, ...rest } = meta; // it is no longer the join of one version
  const textOf = new Map(plan.lines.map((l) => [l.id, l.text]));
  const lines = joinedFrom.lines.map((l) => (textOf.has(l.id) ? { ...l, text: textOf.get(l.id).slice(0, MAX_TEXT) } : l));
  return { ...rest, joinedFrom: { ...joinedFrom, lines, ...(pauseRule ? { pauseRule } : {}) } };
}

/** What `save(links)` returns; when it throws, the files it linked go again: the database holds no row of them. */
export function withLinks(save) {
  const links = [];
  try {
    return save(links);
  } catch (err) {
    links.forEach((file) => fs.rmSync(file, { force: true }));
    throw err;
  }
}

/** The presenter of `version` for the package `pkg`, which only spells its words another way: { ...presenter, assetId }; null when there is no such clip, then the takes are joined as ever. */
export function respelledClip(db, version, pkg, links) {
  const { presenter } = editorSourcePackage(db, version);
  const clip = presenter?.assetId ? db.get('SELECT * FROM assets WHERE id = ?', presenter.assetId) : null;
  const meta = parseJson(clip?.meta_json, null);
  if (meta?.joinedFrom?.engine !== LINES_ENGINE || !Array.isArray(meta.joinedFrom.lines) || !fs.existsSync(clip.path)) return null;
  const id = newId('ast');
  const file = path.join(paths.uploads, `${id}${path.extname(clip.path)}`);
  try {
    fs.linkSync(clip.path, file);
    links.push(file);
  } catch {
    return null; // a disk without hard links: joined again
  }
  const row = { ...clip, id, path: file, created_at: nowIso(), meta_json: JSON.stringify(respelled(meta, pkg.takePlan, pauseRuleOf(db, version.package, version))) };
  const names = Object.keys(row);
  db.run(`INSERT INTO assets (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, ...names.map((n) => row[n]));
  return { ...presenter, assetId: id };
}
