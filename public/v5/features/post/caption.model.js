// App v5 P1A (PR 2): captions per platform. Pure and immutable. The limits are the package schema's (src/content/package-schema.js):
// Instagram caption 1-2200 with up to 30 hashtags, YouTube title 1-100 and description up to 4900. Facebook uses the Instagram caption.
import { STRINGS, fmt } from '../../strings/en.js';

const C = STRINGS.caption;
export const LIMITS = Object.freeze({ caption: 2200, tags: 30, title: 100, description: 4900 });
// A tag starts with a letter, number or _; the vowel marks of Hindi and other scripts (\p{M}) belong to the word after that.
const HASHTAG = /^#[\p{L}\p{N}_][\p{L}\p{M}\p{N}_]{0,59}$/u;
const TAG = '#[\\p{L}\\p{N}_][\\p{L}\\p{M}\\p{N}_]*';

const len = (s) => [...String(s ?? '')].length;
const splitTags = (text) => String(text ?? '').split(/[\s,]+/).filter(Boolean);

// Instagram and Facebook get platforms.instagram.caption and nothing else (src/publishing/publisher.js), so the Hashtags box is that
// caption's last line of hashtags: what he sees is what is posted. The list in `hashtags` is written with the same tags.
export const TAG_LINE = new RegExp(`^${TAG}(?:[\\s,]+${TAG})*,?$`, 'u'); // a line of hashtags and nothing else
const TAGS_IN = new RegExp(TAG, 'gu');
const tagsIn = (text) => String(text ?? '').match(TAGS_IN) ?? [];

/** The caption's last line of hashtags apart from the words above it. */
export function splitCaption(caption) {
  const lines = String(caption ?? '').trimEnd().split('\n');
  const last = lines.at(-1).trim();
  if (!TAG_LINE.test(last)) return { caption: String(caption ?? ''), hashtags: '' };
  return { caption: lines.slice(0, -1).join('\n').trimEnd(), hashtags: splitTags(last).join(' ') };
}

/** The words as they are posted: the text, a blank line, the tags. One line break only when the blank line would not fit. */
export function joinCaption(caption, hashtags) {
  const parts = [String(caption ?? '').trim(), splitTags(hashtags).join(' ')].filter(Boolean);
  const spaced = parts.join('\n\n');
  return len(spaced) === LIMITS.caption + 1 ? parts.join('\n') : spaced;
}

/** Stored tags that are not in the caption (so they were never posted) and are not typed in the fields either. */
export function orphanTags(pkg, fields) {
  const ig = pkg?.platforms?.instagram ?? {};
  const there = new Set([...tagsIn(ig.caption), ...tagsIn(joinCaption(fields?.caption, fields?.hashtags))].map((t) => t.toLowerCase()));
  return Object.freeze((Array.isArray(ig.hashtags) ? ig.hashtags : []).map(String).filter((t) => !there.has(t.toLowerCase())));
}

/** The fields he can edit, as text: { instagram: { caption, hashtags: '#a #b' }, youtube: { title, description } }. */
export function captionsOf(pkg) {
  const ig = pkg?.platforms?.instagram ?? {};
  const yt = pkg?.platforms?.youtube ?? {};
  return Object.freeze({
    instagram: Object.freeze(splitCaption(ig.caption)),
    youtube: Object.freeze({ title: String(yt.title ?? ''), description: String(yt.description ?? '') }),
  });
}

function checkInstagram({ caption, hashtags }) {
  const text = joinCaption(caption, hashtags);
  const tags = splitTags(hashtags);
  if (!text) return { error: C.empty };
  if (len(text) > LIMITS.caption) return { error: fmt(C.tooLong, { max: LIMITS.caption }) };
  const bad = tags.find((t) => !HASHTAG.test(t));
  if (bad) return { error: fmt(C.badTag, { tag: bad }) };
  if (tagsIn(text).length > LIMITS.tags) return { error: fmt(C.manyTags, { max: LIMITS.tags }) };
  return { error: '', value: { caption: text, hashtags: tags } };
}

function checkYoutube({ title, description }) {
  const t = String(title ?? '').trim();
  const d = String(description ?? '').trim();
  if (!t) return { error: C.noTitle };
  if (len(t) > LIMITS.title) return { error: fmt(C.titleLong, { max: LIMITS.title }) };
  if (len(d) > LIMITS.description) return { error: fmt(C.descLong, { max: LIMITS.description }) };
  return { error: '', value: { title: t, description: d } };
}

const CHECK = Object.freeze({ instagram: checkInstagram, youtube: checkYoutube });

/** Why these words cannot be saved or posted, or ''. */
export const captionIssue = (key, fields) => CHECK[key](fields).error;

/** { pkg, error }: a new package with only platform `key`'s words changed, or pkg null and the reason in simple English. */
export function withCaption(pkg, key, fields) {
  const check = CHECK[key];
  if (!check || !pkg?.platforms?.[key]) return { pkg: null, error: C.empty };
  const { error, value } = check(fields);
  if (error) return { pkg: null, error };
  return { pkg: { ...pkg, platforms: { ...pkg.platforms, [key]: { ...pkg.platforms[key], ...value } } }, error: '' };
}

const norm = (s) => String(s ?? '').trim().replace(/\s+/g, ' ');

/** Do the typed words differ from the saved ones (spaces alone are no change)? */
export function captionChanged(pkg, key, fields) {
  const saved = captionsOf(pkg)[key];
  if (!saved) return false;
  return Object.keys(saved).some((f) => norm(saved[f]) !== norm(fields?.[f]));
}

/**
 * Saving a caption or changing the cover of an APPROVED video takes the OK away (a caption makes a new version; a cover changed after
 * approval holds the post). So the first press warns ('warn'); the press after "yes" saves ('save'). An unapproved video saves at once.
 */
export const changeStep = ({ approved, confirmed }) => (approved && !confirmed ? 'warn' : 'save');
