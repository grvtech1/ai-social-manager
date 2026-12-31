// "Your files": what he recorded, added or captured, by kind, newest first, with where each is used. The answer is made
// for a screen: never a path on disk, never the word lists, and not the files the app made for itself (joined takes,
// voice pieces, finished exports).
import { assetUses } from './asset-uses.js';
import { parseJson } from '../core/util.js';
import { lookedAt } from '../qc/looked.js';

export const GROUPS = Object.freeze({
  takes: ['take_video', 'presenter_video', 'audio_narration', 'avatar_video', 'voice_ref'],
  screens: ['screen_recording'],
  pictures: ['screenshot', 'image', 'generated_image', 'presenter_photo', 'studio_backdrop', 'creator_cutout', 'news_cutout'],
  pages: ['page_still'],
  clips: ['ai_video', 'stock_video'],
  music: ['music'],
});
const GROUP_OF = new Map(Object.entries(GROUPS).flatMap(([group, kinds]) => kinds.map((kind) => [kind, group])));
/** Added and removed on Record, Takes, Edit and Settings (uploading one can start work), so only shown here. */
const KEPT_ELSEWHERE = new Set(GROUPS.takes);
/** What can show private things, so his "I looked" is asked before it goes into a video (the same three as QC). */
const NEEDS_LOOK = new Set(['screenshot', 'screen_recording', 'page_still']);
const JOINED_NOTE = 'His own takes, joined by the app';
export const PAGE_SIZE = 40;
export const SHEET_SIZE = 8; // of each kind, when every kind is shown together

// meta_json holds long word lists, so what a list needs of it is read once, and again only when its size changes.
const caches = new WeakMap();
const wordOf = (w) => (typeof w === 'string' ? w : Array.isArray(w) ? w[0] : w?.w ?? w?.word ?? w?.text ?? '');

/** The seconds a file is known to last, or null (a saved 3D shot keeps them in its own papers). */
export function secondsOf(meta) {
  const seconds = Number(meta?.durationS ?? meta?.seconds ?? meta?.shot?.master?.durationS);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

function readMeta(metaJson) {
  const meta = parseJson(metaJson, null) ?? {};
  const words = [meta.title ?? '', ...(meta.words ?? []).map(wordOf), ...(meta.transcript?.words ?? []).map(wordOf)];
  return {
    seconds: secondsOf(meta),
    words: words.join(' ').toLowerCase(),
    copy: Boolean(meta.fromRecording), // the app's own copy of a recording, made into a take
  };
}

/** { seconds, words, copy } of a row with `meta_size` (allRows). */
export function metaOf(db, row) {
  let cache = caches.get(db);
  if (!cache) caches.set(db, (cache = new Map()));
  const hit = cache.get(row.id);
  if (hit && hit.size === row.meta_size) return hit.meta;
  const meta = readMeta(row.meta_size ? db.get('SELECT meta_json FROM assets WHERE id = ?', row.id)?.meta_json : null);
  cache.set(row.id, { size: row.meta_size, meta });
  return meta;
}

function allRows(db) {
  const kinds = [...GROUP_OF.keys()];
  return db.all(
    `SELECT id, kind, path, original_name, license, attribution, usage_rights, privacy_checked, sha256, content_id, created_at, octet_length(meta_json) AS meta_size
     FROM assets WHERE kind IN (${kinds.map(() => '?').join(',')}) AND NOT (kind = 'presenter_video' AND IFNULL(rights_note, '') = ?)
     ORDER BY created_at DESC, id DESC`,
    ...kinds, JOINED_NOTE,
  );
}

export const cursorOf = (row) => `${row.created_at}|${row.id}`;
export function olderThan(after) {
  if (!after) return () => true;
  const [at, id = ''] = String(after).split('|');
  return (row) => row.created_at < at || (row.created_at === at && row.id < id);
}

export function matcher(db, q) {
  const terms = String(q ?? '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
  if (!terms.length) return () => true;
  return (row) => {
    const own = `${row.original_name ?? ''} ${row.attribution ?? ''}`.toLowerCase();
    const { words } = metaOf(db, row);
    return terms.every((term) => own.includes(term) || words.includes(term));
  };
}

/**
 * { groups: [{ kind, count, items, next }], counts, total } for GET /api/files. Without `kind` every kind that has something,
 * a few of each; with one, 40 at a time and `next` to pass back as `after`.
 * `look` = { url(file) -> address or null, exists(file) -> boolean }.
 */
export function listFiles(db, { kind = '', q = '', after = '' } = {}, look) {
  const only = Object.hasOwn(GROUPS, kind) ? kind : '';
  const matches = matcher(db, q);
  const byGroup = new Map(Object.keys(GROUPS).map((group) => [group, []]));
  let total = 0;
  for (const row of allRows(db)) {
    if (metaOf(db, row).copy || !matches(row)) continue;
    byGroup.get(GROUP_OF.get(row.kind)).push(row);
    total += 1;
  }

  const size = only ? PAGE_SIZE : SHEET_SIZE;
  const pages = [...byGroup].filter(([group, rows]) => (only ? group === only : rows.length)).map(([group, rows]) => {
    const rest = only ? rows.filter(olderThan(after)) : rows;
    const shown = rest.slice(0, size);
    return { kind: group, count: rows.length, shown, next: rest.length > shown.length ? cursorOf(shown.at(-1)) : null };
  });

  const uses = assetUses(db, pages.flatMap((page) => page.shown.map((row) => row.id)));
  const titles = new Map(db.all('SELECT id, title FROM content_items').map((v) => [v.id, v.title]));
  const item = (row) => {
    const url = look.exists(row.path) ? look.url(row.path) : null;
    const usedIn = uses.get(row.id);
    return {
      id: row.id,
      kind: row.kind,
      name: row.original_name ?? '',
      addedAt: row.created_at,
      seconds: metaOf(db, row).seconds,
      rights: row.usage_rights ?? '',
      license: row.license ?? '',
      credit: row.attribution ?? '',
      needsLook: NEEDS_LOOK.has(row.kind),
      checked: lookedAt(db, row),
      missing: url === null,
      url,
      video: titles.has(row.content_id) ? { id: row.content_id, title: titles.get(row.content_id) } : null,
      usedIn,
      canDelete: !usedIn.length && !KEPT_ELSEWHERE.has(row.kind),
    };
  };
  const counts = Object.fromEntries([...byGroup].map(([group, rows]) => [group, rows.length])); // every kind, for the drawer's dividers
  return { groups: pages.map(({ shown, ...page }) => ({ ...page, items: shown.map(item) })), counts, total };
}
