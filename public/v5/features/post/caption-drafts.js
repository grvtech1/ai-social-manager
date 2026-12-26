// App v5 W1.4 "Never lose typing": what the Post screen does with kept caption typing. Pure over an injected drafts store (core/drafts.js).
// The kept fields are the ones he can edit: Instagram caption and hashtags, YouTube title and description.
import { captionsOf, splitCaption } from './caption.model.js';

export const DRAFT_FIELDS = Object.freeze({ instagram: Object.freeze(['caption', 'hashtags']), youtube: Object.freeze(['title', 'description']) });
const PLATFORMS = Object.keys(DRAFT_FIELDS);

const freezeFields = (typed) => Object.freeze(Object.fromEntries(PLATFORMS.map((k) => [k, Object.freeze({ ...typed[k] })])));

const STALE = '\u0000'; // a base no saved words have: that draft is held, not put into the field
const words = (text) => String(text ?? '').split(/[\s,]+/).filter(Boolean);
const once = (tags) => tags.filter((t, i) => tags.findIndex((x) => x.toLowerCase() === t.toLowerCase()) === i);

/**
 * A caption box draft kept before the Hashtags box existed holds the whole caption. Its last line of hashtags is kept as Hashtags
 * typing instead, so the tags are not written a second time. No tag he typed is dropped.
 */
function splitKept(drafts, id, pkg) {
  const whole = String(pkg?.platforms?.instagram?.caption ?? '');
  const saved = captionsOf(pkg).instagram;
  const kept = drafts.read(id, 'caption', whole);
  if (!kept) return;
  const old = whole !== saved.caption && !kept.serverChanged; // typed over the whole caption: that box held the tags too
  const { caption, hashtags } = splitCaption(kept.text);
  if (!hashtags && !old) return; // (old with no tag line: he took the tags out)
  const fresh = old || !kept.serverChanged || drafts.read(id, 'caption', saved.caption)?.serverChanged === false;
  const beside = drafts.read(id, 'hashtags', saved.hashtags)?.text ?? (fresh && !old ? saved.hashtags : '');
  drafts.save(id, 'hashtags', once([...words(beside), ...words(hashtags)]).join(' '), fresh ? saved.hashtags : STALE);
  drafts.save(id, 'caption', caption, fresh ? saved.caption : STALE);
}

/**
 * { typed, notice } for a video just opened. typed = the saved words with his kept typing over them. If the saved words are still the
 * ones he typed over, notice = { kind: 'restored' }. If they changed since, they stay (nothing is overwritten) and his typing waits in
 * notice.held ({ instagram: { caption } }) with kind 'changed'. No kept typing: notice null.
 */
export function restoreDrafts(drafts, id, pkg) {
  splitKept(drafts, id, pkg);
  const saved = captionsOf(pkg);
  const found = PLATFORMS.flatMap((key) => DRAFT_FIELDS[key].map((name) => ({ key, name, got: drafts.read(id, name, saved[key][name]) }))).filter((f) => f.got);
  const fresh = found.filter((f) => !f.got.serverChanged);
  const stale = found.filter((f) => f.got.serverChanged);
  const typed = freezeFields(Object.fromEntries(PLATFORMS.map((key) => [key, { ...saved[key], ...Object.fromEntries(fresh.filter((f) => f.key === key).map((f) => [f.name, f.got.text])) }])));
  const held = Object.fromEntries(PLATFORMS.filter((key) => stale.some((f) => f.key === key)).map((key) => [key, Object.fromEntries(stale.filter((f) => f.key === key).map((f) => [f.name, f.got.text]))]));
  const kind = stale.length ? 'changed' : fresh.length ? 'restored' : null;
  return { typed, notice: kind ? Object.freeze({ kind, held: Object.freeze(held) }) : null };
}

/** "Bring back my typing": the held words go into the fields, and are kept again over the words saved now. Returns the new typed. */
export function bringBack(drafts, id, pkg, typed, held) {
  const saved = captionsOf(pkg);
  Object.entries(held).forEach(([key, fields]) => Object.entries(fields).forEach(([name, text]) => drafts.save(id, name, text, saved[key]?.[name])));
  return freezeFields(Object.fromEntries(PLATFORMS.map((key) => [key, { ...typed[key], ...held[key] }])));
}

/**
 * The fields of platform `key` whose kept typing is still the HELD one (notice.held): he has not typed in them since, so the field still
 * shows the saved words and the held draft was not replaced. A save must leave these alone: the notice promised to keep them.
 */
export function heldFields(notice, key, typed, saved) {
  return Object.keys(notice?.held?.[key] ?? {}).filter((name) => typed?.[key]?.[name] === saved?.[key]?.[name]);
}

/** The words of one platform were saved (or cancelled): its kept typing and any write still waiting go, except the fields in `keep`. */
export function forgetPlatform(drafts, writer, id, key, keep = []) {
  (DRAFT_FIELDS[key] ?? []).filter((name) => !keep.includes(name)).forEach((name) => { writer.cancel(id, name); drafts.clear(id, name); });
}

export function forgetAll(drafts, writer, id) {
  PLATFORMS.forEach((key) => forgetPlatform(drafts, writer, id, key));
}
