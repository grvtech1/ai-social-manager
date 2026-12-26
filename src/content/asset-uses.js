// Where a file is used: every version of every video, picture posts, the Edit screen's saved work (drafts, 3D shots, moves)
// and Settings. One answer for the list of files and for Delete, so a file the list calls unused is one Delete accepts.
const ASSET_ID = /ast_[A-Za-z0-9_-]+/g;
const idsIn = (...texts) => new Set(texts.flatMap((text) => String(text ?? '').match(ASSET_ID) ?? []));

// Reading every saved text on each request is too slow with hundreds of videos. A version's package never changes,
// and the others carry their own stamp, so each is read once and again only when the stamp moves.
const caches = new WeakMap();
function cached(db, key, stamp, read) {
  let cache = caches.get(db);
  if (!cache) caches.set(db, (cache = new Map()));
  const hit = cache.get(key);
  if (hit && hit.stamp === stamp) return hit.ids;
  const ids = read();
  cache.set(key, { stamp, ids });
  return ids;
}

// Versions are only ever added, so their index (file id -> the versions that name it) grows by the new rows alone.
// A count that does not match (a restored or cleaned database) starts it again.
const versionIndexes = new WeakMap();
function versionIndex(db) {
  const { rows } = db.get('SELECT COUNT(*) AS rows FROM content_versions');
  let index = versionIndexes.get(db);
  if (!index || index.rows > rows) index = { rows: 0, last: 0, byAsset: new Map() };
  if (index.rows < rows) {
    for (const v of db.all('SELECT rowid AS n, id, content_id, package_json FROM content_versions WHERE rowid > ? ORDER BY rowid', index.last)) {
      for (const assetId of idsIn(v.package_json)) {
        const list = index.byAsset.get(assetId) ?? [];
        if (!list.length) index.byAsset.set(assetId, list);
        list.push({ versionId: v.id, contentId: v.content_id });
      }
      index.last = v.n;
      index.rows += 1;
    }
    versionIndexes.set(db, index);
  }
  return index.byAsset;
}

const SETTING_NAMES = Object.freeze({
  'app.presenter.photoAssetId': 'presenterPhoto',
  'app.imagePosts.creator.assetId': 'creatorPhoto',
  'app.production.voice.indicf5RefAssetId': 'voiceSample',
  'app.production.music.assetId': 'music',
});

/** [path, assetId] of every id a settings value names. */
function settingIds(value, at) {
  if (typeof value === 'string') return [...idsIn(value)].map((id) => [at, id]);
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, child]) => settingIds(child, `${at}.${key}`));
}

function parsed(text) {
  try {
    return JSON.parse(text);
  } catch {
    return String(text); // unreadable: still searched for ids, as "Settings"
  }
}

/** Saved work that belongs to one video but is not in any of its versions. */
function savedWork(db) {
  const drafts = db.all('SELECT content_id, rev, updated_at FROM edit_drafts').map((r) => ({
    content: r.content_id,
    ids: cached(db, `draft:${r.content_id}`, `${r.rev}:${r.updated_at}`, () => {
      const d = db.get('SELECT project_json, base_json, commands_json FROM edit_drafts WHERE content_id = ?', r.content_id);
      return idsIn(d?.project_json, d?.base_json, d?.commands_json);
    }),
  }));
  const shots = db.all('SELECT content_id, rev, updated_at FROM shot_projects').map((r) => ({
    content: r.content_id,
    ids: cached(db, `shot:${r.content_id}`, `${r.rev}:${r.updated_at}`, () => idsIn(db.get('SELECT plan_json FROM shot_projects WHERE content_id = ?', r.content_id)?.plan_json)),
  }));
  const moves = db.all('SELECT id, content_id, updated_at, octet_length(moves_json) AS size FROM move_timelines').map((r) => ({
    content: r.content_id,
    ids: cached(db, `moves:${r.id}`, `${r.updated_at}:${r.size}`, () => idsIn(db.get('SELECT moves_json FROM move_timelines WHERE id = ?', r.id)?.moves_json)),
  }));
  return [...drafts, ...shots, ...moves];
}

/**
 * Clips the app keeps for a video by the video and not by id, so no saved text names them: a saved 3D shot or an AI clip
 * of a run (src/looks/three-d-rows.js, src/cloud/ai-clips-import.js), and the cloud clip work in veo_state (its
 * references and candidates). [{ assetId, content }] of those among `wanted`.
 */
function clipWork(db, wanted) {
  const own = db.all(
    `SELECT id, content_id FROM assets WHERE content_id IS NOT NULL AND kind = 'ai_video' AND id IN (${wanted.map(() => '?').join(',')})
       AND CASE WHEN json_valid(meta_json) THEN COALESCE(json_extract(meta_json, '$.shot'), json_extract(meta_json, '$.runId')) END IS NOT NULL`,
    ...wanted,
  ).map((r) => ({ assetId: r.id, content: r.content_id }));
  const cloud = db.all('SELECT state_json FROM veo_state').flatMap((row) => Object.values(parsed(row.state_json)?.attempts ?? {}).flatMap((attempt) => {
    const ids = idsIn(JSON.stringify(attempt));
    return wanted.filter((id) => ids.has(id)).map((assetId) => ({ assetId, content: attempt?.intent?.contentId ?? '' }));
  }));
  return [...own, ...cloud];
}

/**
 * Where each of `wanted` (asset ids) is used: Map of id -> [{ type: 'video', id, title, now }, { type: 'edit', id, title },
 * { type: 'made', id, title }, { type: 'picture', id, title }, { type: 'settings', what }]. `now` = the video's newest version names it. An id nothing
 * uses has an empty list.
 */
export function assetUses(db, wanted) {
  const uses = new Map(wanted.map((id) => [id, []]));
  if (!uses.size) return uses;
  const videos = new Map(db.all('SELECT id, title, current_version_id AS current FROM content_items').map((v) => [v.id, v]));
  const titleOf = (id) => videos.get(id)?.title ?? '';

  const inVideo = new Map(); // `${assetId} ${contentId}` -> entry
  const versions = versionIndex(db);
  for (const [assetId, list] of uses) {
    for (const { versionId, contentId } of versions.get(assetId) ?? []) {
      const key = `${assetId} ${contentId}`;
      const now = videos.get(contentId)?.current === versionId;
      const entry = inVideo.get(key);
      if (entry) entry.now ||= now;
      else {
        const made = { type: 'video', id: contentId, title: titleOf(contentId), now };
        inVideo.set(key, made);
        list.push(made);
      }
    }
  }

  const inEdit = new Set();
  for (const work of savedWork(db)) {
    for (const [assetId, list] of uses) {
      const key = `${assetId} ${work.content}`;
      if (!work.ids.has(assetId) || inVideo.has(key) || inEdit.has(key)) continue;
      inEdit.add(key);
      list.push({ type: 'edit', id: work.content, title: titleOf(work.content) });
    }
  }

  for (const { assetId, content } of clipWork(db, [...uses.keys()])) {
    const key = `${assetId} ${content}`;
    if (inVideo.has(key) || inEdit.has(key)) continue;
    inEdit.add(key);
    uses.get(assetId).push({ type: 'made', id: content, title: titleOf(content) });
  }

  for (const post of db.all('SELECT id, title, spec_json FROM image_posts')) {
    const ids = idsIn(post.spec_json);
    for (const [assetId, list] of uses) if (ids.has(assetId)) list.push({ type: 'picture', id: post.id, title: post.title });
  }

  for (const row of db.all('SELECT key, value_json FROM settings')) {
    for (const [at, assetId] of settingIds(parsed(row.value_json), row.key)) {
      const list = uses.get(assetId);
      const what = SETTING_NAMES[at] ?? 'other';
      if (list && !list.some((u) => u.type === 'settings' && u.what === what)) list.push({ type: 'settings', what });
    }
  }
  return uses;
}

const SETTING_WORDS = Object.freeze({
  presenterPhoto: 'your presenter photo', creatorPhoto: 'your photo on picture posts', voiceSample: 'your voice sample', music: 'the music for new videos', other: 'Settings',
});

/** One plain sentence part naming where a file is used, for the refusal of Delete. */
export function usedWords(list) {
  return list.map((u) => {
    if (u.type === 'settings') return SETTING_WORDS[u.what];
    if (u.type === 'picture') return `the picture post "${u.title}"`;
    if (u.type === 'edit') return `unsaved Edit work of "${u.title}"`;
    if (u.type === 'made') return `the saved clips of "${u.title}"`;
    return `the video "${u.title}"`;
  }).join(', ');
}
