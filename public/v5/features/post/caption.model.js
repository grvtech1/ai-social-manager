// App v5 P1A (PR 2): captions per platform. Pure and immutable. The limits are the package schema's (src/content/package-schema.js):
// Instagram caption 1-2200 with up to 30 hashtags, YouTube title 1-100 and description up to 4900. Facebook uses the Instagram caption.
import { STRINGS, fmt } from '../../strings/en.js';

const C = STRINGS.caption;
export const LIMITS = Object.freeze({ caption: 2200, tags: 30, title: 100, description: 4900 });
const HASHTAG = /^#[\p{L}\p{N}_]{1,60}$/u;

const len = (s) => [...String(s ?? '')].length;
const splitTags = (text) => String(text ?? '').split(/[\s,]+/).filter(Boolean);

/** The fields he can edit, as text: { instagram: { caption, hashtags: '#a #b' }, youtube: { title, description } }. */
export function captionsOf(pkg) {
  const ig = pkg?.platforms?.instagram ?? {};
  const yt = pkg?.platforms?.youtube ?? {};
  return Object.freeze({
    instagram: Object.freeze({ caption: String(ig.caption ?? ''), hashtags: (Array.isArray(ig.hashtags) ? ig.hashtags : []).join(' ') }),
    youtube: Object.freeze({ title: String(yt.title ?? ''), description: String(yt.description ?? '') }),
  });
}

function checkInstagram({ caption, hashtags }) {
  const text = String(caption ?? '').trim();
  const tags = splitTags(hashtags);
  if (!text) return { error: C.empty };
  if (len(text) > LIMITS.caption) return { error: fmt(C.tooLong, { max: LIMITS.caption }) };
  const bad = tags.find((t) => !HASHTAG.test(t));
  if (bad) return { error: fmt(C.badTag, { tag: bad }) };
  if (tags.length > LIMITS.tags) return { error: fmt(C.manyTags, { max: LIMITS.tags }) };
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
