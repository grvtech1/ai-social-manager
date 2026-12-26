import fs from 'node:fs';
import path from 'node:path';
import { getItem, currentVersion, packageHash } from './store.js';
import { packageSchema } from './package-schema.js';
import { invalid, notFound } from '../core/errors.js';
import { newId, nowIso, parseJson, sha256File } from '../core/util.js';
import { mediaUrl } from '../web/http.js';
import { paths } from '../config.js';
import { insideDir, isNetworkPath } from '../core/safe-paths.js';
import { editorSourcePackage } from './editor-source.js';
import { ownedMediaFile } from './editor-preview.js';

export function editorMedia(db, {contentId,query = '',kind = null} = {}) {
  getItem(db,contentId);
  if (typeof query !== 'string' || query.length > 200) throw invalid('Search with at most 200 characters');
  const q = query.toLowerCase().trim();
  return db.all("SELECT * FROM assets WHERE content_id = ? OR (kind = 'music' AND content_id IS NULL) ORDER BY created_at DESC LIMIT 2000",contentId)
    .filter((a) => (!kind || a.kind === kind) && (!q || [a.original_name,a.kind,a.license,a.attribution].some((s) => String(s ?? '').toLowerCase().includes(q))))
    .map((a) => ({ id:a.id,name:a.original_name,kind:a.kind,sha256:a.sha256,license:a.license,rights:a.usage_rights,...(a.kind === 'music' ? {platforms:parseJson(a.platforms_allowed_json,[])} : {}),missing:!a.path || isNetworkPath(a.path) || !fs.existsSync(a.path),url:a.path && insideDir(paths.data,a.path) ? mediaUrl(paths.data,a.path) : null }));
}

export function listEditorPresets(db) {
  return db.all('SELECT * FROM editor_presets ORDER BY name COLLATE NOCASE').map((r) => {
    const { cardStyle, ...settings } = parseJson(r.settings_json,{});
    return {id:r.id,name:r.name,settings,...(cardStyle ? {cardStyle} : {}),updatedAt:r.updated_at};
  });
}
export function saveEditorPreset(db,{name,settings,cardStyle}) {
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 80) throw invalid('A preset needs a name of 1–80 characters');
  // Presets contain appearance/audio choices only: no media, captions, secrets or consent.
  const parsed = packageSchema.shape.editSettings.safeParse(settings);
  if (!parsed.success || !packageSchema.shape.cardStyle.safeParse(cardStyle).success) throw invalid('Preset settings are invalid');
  const safe = structuredClone(parsed.data ?? {});
  delete safe.transforms;
  delete safe.inserts; // this video's cards over its own words, never a reusable look
  delete safe.effects; // and its effects, which stand on its own words too
  if (safe.captions) { delete safe.captions.cues; delete safe.captions.lines; }
  if (safe.music) { delete safe.music.assetId; delete safe.music.enabled; }
  const id = newId('pre');
  const now = nowIso();
  db.run('INSERT INTO editor_presets (id,name,settings_json,created_at,updated_at) VALUES (?,?,?,?,?)',id,name.trim(),JSON.stringify({...safe,...(cardStyle ? {cardStyle} : {})}),now,now);
  return {id,name:name.trim(),settings:safe,...(cardStyle ? {cardStyle} : {})};
}

export function referencedAssets(pkg) {
  const ids = new Set();
  function visit(value) {
    if (!value || typeof value !== 'object') return;
    if (typeof value.assetId === 'string' && value.assetId) ids.add(value.assetId);
    if (Array.isArray(value)) value.forEach(visit);
    else Object.values(value).forEach(visit);
  }
  visit(pkg);
  if(pkg.voice?.narrationAssetId)ids.add(pkg.voice.narrationAssetId);
  for (const p of pkg.takePlan?.points ?? []) { if(p.takeId) ids.add(p.takeId); for(const a of p.alternatives ?? []) if(a.takeId) ids.add(a.takeId); }
  for (const l of pkg.takePlan?.lines ?? []) if(l.takeId) ids.add(l.takeId);
  for (const x of pkg.takePlan?.takeExcludes ?? []) ids.add(x.takeId);
  for (const x of [...(pkg.takePlan?.wordCuts ?? []), ...(pkg.takePlan?.speedRanges ?? []), ...(pkg.editSettings?.inserts ?? [])]) ids.add(x.takeId);
  for (const x of pkg.editSettings?.effects ?? []) ids.add(x.anchor.takeId);
  return [...ids];
}

// A portable folder contains only the exact version's referenced media, never the whole uploads folder.
export async function packageEditorProject(db,contentId,{includeMedia=false,versionId=null}={}) {
  getItem(db,contentId);
  const version = currentVersion(db,contentId);
  if (!version || (versionId && version.id !== versionId)) throw invalid('The applied version changed; reopen the editor before packaging');
  const pkg = editorSourcePackage(db,version);
  const id = newId('project');
  const dir = path.join(paths.exports,contentId,id);
  fs.mkdirSync(path.join(dir,'media'),{recursive:true});
  const assets = [];
  for (const assetId of referencedAssets(pkg)) {
    const a = db.get('SELECT * FROM assets WHERE id = ?',assetId);
    if (!a || (a.content_id && a.content_id !== contentId)) { assets.push({id:assetId,missing:true}); continue; }
    // The package never follows an arbitrary database path into unrelated local folders.
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(a.id) || !ownedMediaFile(a.path)) { assets.push({id:assetId,kind:a.kind,name:a.original_name,missing:true}); continue; }
    const digest = await sha256File(a.path);
    if (digest !== a.sha256) throw invalid(`Media changed on disk: ${a.original_name}. Relink it before packaging.`);
    const ext = path.extname(a.path).toLowerCase().replace(/[^.a-z0-9]/g,'');
    const relative = `media/${a.id}${ext}`;
    if (includeMedia) {
      const target=path.join(dir,relative);
      fs.copyFileSync(a.path,target,fs.constants.COPYFILE_EXCL);
      if(await sha256File(target)!==digest || await sha256File(a.path)!==digest)throw invalid(`Media changed while packaging: ${a.original_name}. The incomplete package must not be used.`);
    }
    assets.push({id:a.id,name:a.original_name,kind:a.kind,sha256:digest,relativePath:includeMedia?relative:null,missing:false,license:a.license,rights:a.usage_rights,attribution:a.attribution});
  }
  const manifest = {format:'ai-popup-project',schemaVersion:1,contentId,versionId:version.id,versionNo:version.version_no,packageHash:packageHash(pkg),createdAt:nowIso(),package:pkg,assets,needsReview:true};
  fs.writeFileSync(path.join(dir,'project.json'),JSON.stringify(manifest,null,2),'utf8');
  db.audit('owner','editor.package',contentId,{versionId:version.id,includeMedia,assets:assets.length,missing:assets.filter(a=>a.missing).length});
  return {manifestUrl:mediaUrl(paths.data,path.join(dir,'project.json')),directory:dir,missing:assets.filter(a=>a.missing).map(a=>a.id),assets:assets.length};
}
