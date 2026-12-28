// What this video has that the one made before it had not, in numbers: Check says it in one line above the video ("New since version 4:
// 1 sentence less, 1 caption changed"). Only for a video cut from his recordings, and only what the two saved versions tell for sure.
import { parseJson } from '../core/util.js';
import { withLineNames } from './empty-points.js';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Two lists by key: how many came, went and are not the same any more. */
function against(before, after, keyOf) {
  const [was, is] = [before, after].map((list) => new Map((list ?? []).map((x) => [keyOf(x), x])));
  return {
    more: [...is.keys()].filter((k) => !was.has(k)).length,
    less: [...was.keys()].filter((k) => !is.has(k)).length,
    changed: [...is].filter(([k, x]) => was.has(k) && !same(was.get(k), x)).length,
  };
}

const played = (pkg) => (pkg.takePlan?.lines ?? []).filter((l) => l.status === 'kept').map(({ id, text }) => ({ id, text }));
/** The cuts inside what is played, but for those in a sentence that is in one of the two versions only: it came or went with them. */
const cuts = (pkg, both) => {
  const alone = (pkg.takePlan?.lines ?? []).filter((l) => l.status === 'kept' && !both.has(l.id));
  return (pkg.takePlan?.pieces ?? []).flatMap((p) => (p.cutouts ?? []).filter((c) => !alone.some((l) => l.takeId === p.takeId && c.start >= l.start && c.end <= l.end)).map((c) => ({ key: `${p.takeId}:${c.start}:${c.end}` })));
};
const files = (pkg) => (pkg.editSettings?.inserts ?? []).filter((i) => i.look === 'file');

/**
 * `after` with the names its sentences had in `before`. A sentence's id is its place in the text, so another opening moves the names on; what he says at
 * the same second of the same take is the same sentence.
 */
function namedAsBefore(before, after) {
  const keptIn = (pkg) => (pkg.takePlan?.lines ?? []).filter((l) => l.status === 'kept' && l.takeId);
  const at = (l) => `${l.takeId} ${l.start}`;
  const was = new Map(keptIn(before).map((l) => [at(l), l.id]));
  const found = new Map(keptIn(after).flatMap((l) => (was.has(at(l)) ? [[l.id, was.get(at(l))]] : [])));
  if ([...found].every(([now, then]) => now === then)) return after;
  const used = new Set(found.values());
  return withLineNames(after, (id) => found.get(id) ?? (used.has(id) ? `new ${id}` : id));
}

/** { sentences, cuts, captions, effects, clips }, each { more, less, changed }, or null when nothing of these differs. */
export function newsBetween(before, now) {
  const after = namedAsBefore(before, now);
  const both = new Set(played(after).map((l) => l.id).filter((id) => played(before).some((l) => l.id === id))); // the caption of a sentence that went is no news of its own
  const [was, is] = [before, after].map((pkg) => (pkg.editSettings?.captions?.lines ?? []).filter((c) => both.has(c.lineId)));
  const captions = against(was, is, (c) => c.lineId);
  const news = {
    sentences: against(played(before), played(after), (l) => l.id),
    cuts: against(cuts(before, both), cuts(after, both), (c) => c.key),
    captions: { more: 0, less: 0, changed: captions.more + captions.less + captions.changed }, // each is one sentence whose caption reads or stands differently
    effects: against(before.editSettings?.effects, after.editSettings?.effects, (e) => e.id),
    clips: against(files(before), files(after), (i) => `${i.takeId}:${i.fromWord}`),
  };
  return Object.values(news).some((n) => n.more || n.less || n.changed) ? news : null;
}

/** { since, ...newsBetween } against the newest version before this one that was made into a video; null without one. */
export function versionNews(db, contentId, version) {
  if (!version?.package?.takePlan?.lines) return null;
  const row = db.get(`SELECT v.version_no, v.package_json FROM content_versions v WHERE v.content_id = ? AND v.version_no < ?
    AND EXISTS (SELECT 1 FROM renders r WHERE r.version_id = v.id AND r.status = 'succeeded') ORDER BY v.version_no DESC LIMIT 1`, contentId, version.version_no);
  const before = parseJson(row?.package_json, null);
  const news = before?.takePlan?.lines ? newsBetween(before, version.package) : null;
  return news && { since: row.version_no, ...news };
}
