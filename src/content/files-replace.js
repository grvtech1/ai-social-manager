// "Your files": what can take the place of a file that is missing in a video, and for every other file of that sort why
// it cannot. The rules are those of the Edit screen's asset.relink (content/edit-drafts.js), which still has the last word:
// the same kind, this video's own file (music may be shared), about the same length, and for a take the very same file.
import { notFound } from '../core/errors.js';
import { parseJson } from '../core/util.js';
import { assetUses } from './asset-uses.js';
import { relinkTolerance } from './edit-drafts.js';
import { GROUPS } from './files-list.js';

const MOST = 200;
/** The sorts that have a length. A file of one of these with none stored is not said to fit. */
const TIMED = new Set(['take_video', 'screen_recording', 'ai_video', 'stock_video', 'presenter_video', 'avatar_video', 'music', 'audio_narration']);

const secondsOf = (row) => {
  const seconds = Number(parseJson(row.meta_json, {})?.durationS);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
};

const groupKinds = (kind) => Object.values(GROUPS).find((kinds) => kinds.includes(kind)) ?? [kind];

/**
 * { missing, video, problem, tolerance, choices } for GET /api/files/replace.
 * problem: null | 'here' (nothing is missing) | 'notYours' (the file was never this video's) | 'notUsed'.
 * choices[].why: null (it can be used) | 'gone' | 'kind' | 'otherVideo' | 'noVideo' | 'noRight' | 'otherTake' | 'length'.
 * choices[].unsure: it can be used but its length, or the missing one's, is not known. Order: fits, unsure, the rest.
 * `look` = { url(file) -> address or null, exists(file) -> boolean }.
 */
export function replaceChoices(db, { assetId = '', contentId = '' } = {}, look) {
  const video = db.get('SELECT id, title FROM content_items WHERE id = ?', contentId);
  if (!video) throw notFound('Video');
  const original = db.get('SELECT * FROM assets WHERE id = ?', assetId);
  if (!original) throw notFound('File');

  const belongs = (row) => row.content_id === contentId || (row.kind === 'music' && row.content_id === null);
  // The current version or the unsaved Edit work: an older version that names it changes nothing.
  const used = () => assetUses(db, [original.id]).get(original.id)
    .some((use) => use.id === contentId && (use.type === 'edit' || (use.type === 'video' && use.now !== false)));
  const problem = look.exists(original.path) ? 'here' : !belongs(original) ? 'notYours' : used() ? null : 'notUsed';

  const length = secondsOf(original);
  const tolerance = length ? relinkTolerance(length) : null;
  const titles = new Map(db.all('SELECT id, title FROM content_items').map((v) => [v.id, v.title]));

  const whyNot = (row, seconds) => {
    if (!look.exists(row.path)) return 'gone';
    if (row.kind !== original.kind) return 'kind';
    if (!belongs(row)) return row.content_id ? 'otherVideo' : 'noVideo';
    if (!row.usage_rights) return 'noRight';
    if (original.kind === 'take_video') return row.sha256 === original.sha256 ? null : 'otherTake';
    return length && seconds && Math.abs(seconds - length) > tolerance ? 'length' : null;
  };

  const kinds = groupKinds(original.kind);
  const rows = problem ? [] : db.all(
    `SELECT id, kind, path, original_name, sha256, usage_rights, content_id, created_at, meta_json FROM assets
     WHERE id <> ? AND kind IN (${kinds.map(() => '?').join(',')}) ORDER BY created_at DESC, id DESC`,
    original.id, ...kinds,
  );
  const choices = rows.map((row) => {
    const seconds = secondsOf(row);
    const why = whyNot(row, seconds);
    return {
      id: row.id,
      kind: row.kind,
      name: row.original_name ?? '',
      addedAt: row.created_at,
      seconds,
      url: why === 'gone' ? null : look.url(row.path),
      why,
      // The very same file needs no length to compare.
      ...(!why && TIMED.has(row.kind) && row.sha256 !== original.sha256 && !(length && seconds) ? { unsure: true } : {}),
      other: why === 'otherVideo' ? titles.get(row.content_id) ?? '' : '',
    };
  });
  return {
    missing: { id: original.id, kind: original.kind, name: original.original_name ?? '', seconds: length },
    video: { id: video.id, title: video.title },
    problem,
    tolerance,
    choices: [...choices.filter((c) => !c.why && !c.unsure), ...choices.filter((c) => c.unsure), ...choices.filter((c) => c.why)].slice(0, MOST),
  };
}
