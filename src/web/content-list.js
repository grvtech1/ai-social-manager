// v2 Videos list (9 Nov fix): what GET /api/content adds to each row so the list can show the real video. coverUrl is the /files/ address
// of the cover of the LATEST finished render of the CURRENT version (the render the video page shows), only when that file is on disk
// inside the data folder (else the row shows a placeholder); renderedAt is when that render was made; topic is the title of the topic the
// video came from. One query for the renders and one for the topics, whatever the length of the list. The rows given are not edited.
import fs from 'node:fs';
import { mediaUrl } from './http.js';

const marks = (n) => Array.from({ length: n }, () => '?').join(',');

function latestRenders(db, versionIds) {
  if (!versionIds.length) return new Map();
  const rows = db.all(`SELECT version_id, cover_path, created_at FROM renders WHERE status = 'succeeded' AND version_id IN (${marks(versionIds.length)}) ORDER BY created_at DESC, rowid DESC`, ...versionIds);
  const latest = new Map();
  for (const r of rows) if (!latest.has(r.version_id)) latest.set(r.version_id, r);
  return latest;
}

function topicTitles(db, topicIds) {
  if (!topicIds.length) return new Map();
  return new Map(db.all(`SELECT id, title FROM topics WHERE id IN (${marks(topicIds.length)})`, ...topicIds).map((t) => [t.id, t.title]));
}

const coverOf = (render, dataDir) => (render?.cover_path && fs.existsSync(render.cover_path) ? mediaUrl(dataDir, render.cover_path) : null);

/** listExtras(db, items, dataDir) -> new rows: each item plus { coverUrl, renderedAt, topic } (null when unknown). */
export function listExtras(db, items, dataDir) {
  if (!items.length) return [];
  const unique = (pick) => [...new Set(items.map(pick).filter(Boolean))];
  const renders = latestRenders(db, unique((i) => i.current_version_id));
  const topics = topicTitles(db, unique((i) => i.topic_id));
  return items.map((i) => {
    const render = renders.get(i.current_version_id) ?? null;
    return { ...i, coverUrl: coverOf(render, dataDir), renderedAt: render?.created_at ?? null, topic: topics.get(i.topic_id) ?? null };
  });
}
