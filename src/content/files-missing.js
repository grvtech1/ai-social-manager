// The files of a video that are in no edit because they have no words, for the lists (Home) and for Check: one query, whatever the number of videos. The
// record of a take holds every word of it (100 KB and more), so only what the rule asks for is read: its rule stays filesWithoutWords (takes-heard.js).
import { parseJson } from '../core/util.js';
import { filesWithoutWords } from './takes-heard.js';
import { MAX_TAKES, TAKE_KIND } from './takes-job.js';

const NEEDED = `CASE WHEN json_valid(meta_json) THEN json_object('exclude', json_extract(meta_json, '$.exclude'), 'takeLook', json_object('seconds', json_extract(meta_json, '$.takeLook.seconds')),
  'transcript', CASE WHEN json_array_length(meta_json, '$.transcript.words') > 0
    THEN json_object('source', json_extract(meta_json, '$.transcript.source'), 'words', json_array(json_extract(meta_json, '$.transcript.words[0]'))) END) ELSE '{}' END`;

/** -> Map content id -> { files: how many he uses, names: of those without words }. A video that misses none is not in it. */
export function filesMissing(db, contentIds) {
  if (!contentIds.length) return new Map();
  const rows = db.all(`SELECT id, content_id, original_name, ${NEEDED} AS meta_json FROM assets WHERE kind = ? AND content_id IN (${contentIds.map(() => '?').join(',')}) ORDER BY created_at DESC, id DESC`, TAKE_KIND, ...contentIds);
  const found = [...Map.groupBy(rows, (r) => r.content_id)].map(([id, takes]) => [id, filesWithoutWords(takes.slice(0, MAX_TAKES).reverse().map((t) => ({ ...t, meta: parseJson(t.meta_json, {}) })))]);
  return new Map(found.filter(([, info]) => info).map(([id, { files, without }]) => [id, { files, names: without.map((f) => f.name) }]));
}
