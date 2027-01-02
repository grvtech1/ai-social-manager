// Post, "Before it goes out": what each platform is told, and what a change to it does. Pure and immutable: no DOM, no network.
// The limits are the package schema's (src/content/package-schema.js); the 500 letters of all tags together are YouTube's own.
import { STRINGS, fmt } from '../../strings/en.js';
import { BG } from '../../strings/en.post-details.js';
import { SENDS_AGAIN } from './after-post.model.js';
import { TAG_LINE } from './caption.model.js';
import { PLATFORM_ORDER, offeredOf } from './post.model.js';

export const LIMITS = Object.freeze({ tags: 15, tag: 60, tagsTogether: 500, partner: 120, cover: 60, cta: 120, caption: 2200, description: 4900 });
export const CTA_KINDS = Object.freeze(['follow', 'subscribe', 'comment', 'save', 'share']);
const PAID = 'Paid partnership: '; // the line src/scripting/platform.js writes into a new package
const LIST = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });
const NAMES = STRINGS.post.platform;

const tidy = (s) => String(s ?? '').trim().replace(/\s+/g, ' ');
export const listNames = (keys) => LIST.format(PLATFORM_ORDER.filter((k) => keys.includes(k)).map((k) => NAMES[k]));

/** The saved values of the slip. A field an old package does not have is empty or off, never made up. */
export function savedDetails(pkg) {
  const yt = pkg?.platforms?.youtube ?? {};
  return Object.freeze({
    yt: Boolean(yt.containsSyntheticMedia),
    meta: Boolean(pkg?.platforms?.instagram?.isAiGenerated),
    tags: Object.freeze((Array.isArray(yt.tags) ? yt.tags : []).map(String)),
    partner: tidy(pkg?.disclosures?.sponsorship),
    cover: String(pkg?.cover?.text ?? ''),
    ctaText: String(pkg?.cta?.text ?? ''),
    ctaKind: String(pkg?.cta?.action ?? ''),
  });
}

/** What is AI in this video, as the app has it noted. forced = the app's check needs both labels on (src/qc/checks.js disclosure.ai). */
export function aiFacts(pkg) {
  const d = pkg?.disclosures ?? {};
  const clips = Boolean(d.syntheticVideo) || (pkg?.scenes ?? []).some((s) => s.broll?.kind === 'ai' && s.broll.assetId);
  const person = d.aiTwin ? ['twin'] : [d.syntheticVoice && 'voice', d.syntheticPresenter && 'presenter'];
  return Object.freeze({
    parts: Object.freeze([...person, clips && 'clips', d.aiGeneratedVisuals && 'images'].filter(Boolean)),
    forced: Boolean(d.syntheticPresenter) || clips,
  });
}

export const whatOf = (facts) => LIST.format(facts.parts.map((p) => BG.ai[p]));

/** The platforms the slip speaks about: the video's own that Settings has on (Facebook comes with Instagram); all when none is known. */
export function platformsOf({ targets = [], enabled = [] } = {}) {
  const offered = offeredOf(targets).filter((k) => enabled.includes(k));
  const keys = offered.length ? offered : PLATFORM_ORDER;
  return Object.freeze({ youtube: keys.includes('youtube'), meta: Object.freeze(['instagram', 'facebook'].filter((k) => keys.includes(k))) });
}

// The words decide what a viewer reads (the old editor renames or clears the partner and leaves them): any line that starts
// "paid partnership:", in any capitals, is a paid line, and there is to be one at most.
const PAID_LINE = /^\s*paid partnership:(.*)$/i;
const paidName = (line) => { const found = PAID_LINE.exec(line); return found ? tidy(found[1]) : null; };
const EVERY = Object.freeze({ youtube: true, meta: Object.freeze(['instagram']) });
const wordsOf = (pkg, on) => [on.youtube && pkg?.platforms?.youtube?.description, on.meta.length > 0 && pkg?.platforms?.instagram?.caption]
  .filter((t) => typeof t === 'string');

/**
 * The paid lines in the words of the platforms `on`: missing = a partner is saved and some words do not name them; stray = another
 * name standing in a paid line (null = none); double = two paid lines in one text.
 */
export function paidState(pkg, on = EVERY) {
  const partner = tidy(savedDetails(pkg).partner).toLowerCase();
  const places = wordsOf(pkg, on).map((t) => t.split('\n').map(paidName).filter((n) => n !== null));
  const names = (n) => Boolean(partner) && n.toLowerCase() === partner;
  return Object.freeze({
    missing: Boolean(partner) && places.some((p) => !p.some(names)),
    stray: places.flat().find((n) => !names(n)) ?? null,
    double: places.some((p) => p.length > 1),
  });
}

/** The words of every platform of `on` have a paid line that names `name`. */
export const namedInWords = (pkg, on, name) => {
  const want = tidy(name).toLowerCase();
  const texts = wordsOf(pkg, on);
  return Boolean(want) && texts.length > 0 && texts.every((t) => t.split('\n').some((l) => paidName(l)?.toLowerCase() === want));
};

/** The paid line that stands in the words of `on`, as written ('Paid partnership: Oldco'), or ''. */
export const paidLineIn = (pkg, on = EVERY) => {
  const name = wordsOf(pkg, on).flatMap((t) => t.split('\n').map(paidName)).find((n) => n !== null);
  return name === undefined ? '' : `${PAID}${name}`;
};

/** A partner is saved but the words the viewer reads do not say so. */
export const paidMissing = (pkg, on = EVERY) => paidState(pkg, on).missing;

/** The words do not say exactly what is saved: writing the line (or taking it out) would change them. */
export const paidWrong = (pkg, on = EVERY) => {
  const { missing, stray, double } = paidState(pkg, on);
  return missing || double || stray !== null;
};

const tagWords = (n) => (n === 0 ? BG.sum.noTags : n === 1 ? BG.sum.oneTag : fmt(BG.sum.manyTags, { n }));

/** The platforms of `on` that a change still reaches: one that already has the video is not spoken for. */
export const stillOpen = (on, sent = []) => ({ youtube: on.youtube && !sent.includes('youtube'), meta: on.meta.filter((k) => !sent.includes(k)) });

/** { lines, warnings }: the closed slip, made from the saved values alone. on = platformsOf(). */
// goes = the platforms this video goes to or went to: the plain lines name only those (null = not known, all are named).
// The warnings keep speaking of `on`: the app's check wants both labels whatever the platforms are.
export function summary(pkg, on, sent = [], goes = null) {
  const s = savedDetails(pkg);
  const facts = aiFacts(pkg);
  // a platform that already has the video was told what it was told: its saved values are not said as if it had them
  const there = [on.youtube && 'youtube', ...on.meta].filter((k) => k && sent.includes(k));
  const { youtube, meta: metaKeys } = stillOpen(on, sent);
  const meta = listNames(metaKeys);
  const { stray } = paidState(pkg, on);
  const going = (k) => !goes || goes.includes(k);
  const told = listNames(metaKeys.filter(going));
  const lines = [
    there.length > 0 && fmt(there.length > 1 ? BG.sum.hasMany : BG.sum.hasOne, { names: listNames(there) }),
    youtube && going('youtube') && fmt(BG.sum.yt, { tags: tagWords(s.tags.length), flag: s.yt ? BG.sum.ytOn : BG.sum.ytOff }),
    told && fmt(s.meta ? BG.sum.metaOn : BG.sum.metaOff, { names: told }),
    s.partner ? fmt(BG.sum.partner, { name: s.partner }) : stray === null && BG.sum.noPartner,
    stray !== null && fmt(s.partner ? BG.sum.strayToo : BG.sum.stray, { line: `${PAID}${stray}` }),
  ].filter(Boolean);
  // the app's check wants both labels on, whatever the platforms are (src/qc/checks.js)
  const missing = (youtube || metaKeys.length > 0) && !(s.yt && s.meta);
  const notTold = metaKeys.length > 0 && !s.meta && facts.parts.length > 0;
  const warnings = [
    facts.forced && missing && fmt(BG.warn.forced, { what: whatOf(facts) }),
    !facts.forced && notTold && fmt(metaKeys.length > 1 ? BG.warn.metaMissingMany : BG.warn.metaMissingOne, { what: whatOf(facts), names: meta }),
    paidMissing(pkg, { youtube, meta: metaKeys }) && BG.warn.noLine,
  ].filter(Boolean);
  return Object.freeze({ lines: Object.freeze(lines), warnings: Object.freeze(warnings) });
}

const low = (t) => t.toLowerCase();
const has = (list, tag) => list.some((t) => low(t) === low(tag));

/** A tag draft is what he added and what he took off, so it goes on top of whatever list is saved now. */
export const tagDraft = (saved, list) => Object.freeze({ added: list.filter((t) => !saved.includes(t)), removed: saved.filter((t) => !list.includes(t)) });
const tagsWith = (saved, { added = [], removed = [] }) => {
  const kept = saved.filter((t) => !has(removed, t));
  return [...kept, ...added.filter((t) => !has(kept, t))];
};

// ---- the draft: only what differs from the saved value, each with the saved value it was made over (base) ----
const savedOf = (s, field) => (field === 'paid' ? Boolean(s.partner) : s[field]);
// what a change was made over: for the paid switch that is the partner it was about, so another name set elsewhere is a question
const baseOf = (s, field) => (field === 'paid' ? s.partner : s[field]);
// spaces alone make no difference: that is how the words are saved
const same = (a, b) => (typeof a === 'string' && typeof b === 'string' ? tidy(a) === tidy(b) : a === b);
const BASED = Object.freeze(['yt', 'meta', 'paid', 'partner', 'cover', 'ctaText', 'ctaKind']);
const PAID_FIELDS = Object.freeze(['paid', 'partner']);
const without = (object, keys) => Object.fromEntries(Object.entries(object).filter(([k]) => !keys.includes(k)));
const fieldsOf = (field) => (field === 'partner' ? PAID_FIELDS : [field]);

/** { draft, base } after `patch`, or (with no patch) as the video stands now: what is the same as the saved value is dropped. */
export function drafted(pkg, { draft = {}, base = {} }, patch = {}) {
  const s = savedDetails(pkg);
  const entries = Object.entries({ ...draft, ...patch }).map(([field, value]) => {
    if (field === 'tags') return [field, tagDraft(s.tags, tagsWith(s.tags, value))];
    return [field, value];
  });
  const named = entries.some(([field, value]) => field === 'partner' && value && !same(value, s.partner));
  const kept = entries.filter(([field, value]) => {
    if (field === 'tags') return value.added.length + value.removed.length > 0;
    if (field === 'writeLine') return value && paidWrong(pkg);
    // "no" is kept beside a typed name, which would mean "yes" by itself (values)
    if (field === 'paid' && !value && named) return true;
    return !same(value, savedOf(s, field));
  });
  return {
    draft: Object.fromEntries(kept),
    base: Object.fromEntries(kept.filter(([f]) => BASED.includes(f)).map(([f]) => [f, Object.hasOwn(base, f) ? base[f] : baseOf(s, f)])),
  };
}

/** The fields he changed whose saved value moved since: 'yt', 'meta', 'partner' (the switch and the name), 'cover', 'ctaText', 'ctaKind'. */
export function conflicts(pkg, { draft = {}, base = {} }) {
  const s = savedDetails(pkg);
  const moved = BASED.filter((f) => Object.hasOwn(draft, f) && Object.hasOwn(base, f) && !same(base[f], baseOf(s, f)) && !same(draft[f], savedOf(s, f)));
  return Object.freeze([...new Set(moved.map((f) => (PAID_FIELDS.includes(f) ? 'partner' : f)))]);
}

/** He keeps his own value: it now stands over the value saved now. */
export function keepMine(pkg, { draft, base }, field) {
  const s = savedDetails(pkg);
  const mine = fieldsOf(field).filter((f) => Object.hasOwn(draft, f));
  return { draft, base: { ...base, ...Object.fromEntries(mine.map((f) => [f, baseOf(s, f)])) } };
}

/** He takes the saved value: his change of that field is dropped. */
export const useSaved = ({ draft, base }, field) => ({ draft: without(draft, fieldsOf(field)), base: without(base, fieldsOf(field)) });

/** What the controls show: his draft over the saved values. A forced label that is on stays on. draft = only the fields he touched. */
export function values(pkg, draft = {}) {
  const s = savedDetails(pkg);
  const { forced } = aiFacts(pkg);
  return Object.freeze({
    yt: forced && s.yt ? true : draft.yt ?? s.yt,
    meta: forced && s.meta ? true : draft.meta ?? s.meta,
    tags: draft.tags ? tagsWith(s.tags, draft.tags) : s.tags,
    paid: draft.paid ?? (Boolean(draft.partner) || Boolean(s.partner)), // a typed name means paid, unless he said no
    partner: draft.partner ?? s.partner,
    cover: draft.cover ?? s.cover,
    ctaText: draft.ctaText ?? s.ctaText,
    ctaKind: draft.ctaKind ?? s.ctaKind,
  });
}

const partnerOf = (v) => (v.paid ? tidy(v.partner) : '');

/** The names of what differs from the saved package: 'yt', 'meta', 'tags', 'partner', 'cover', 'cta'. */
export function changes(pkg, draft = {}) {
  const s = savedDetails(pkg);
  const v = values(pkg, draft);
  const partner = partnerOf(v) !== s.partner || (v.paid && !partnerOf(v)) || (Boolean(draft.writeLine) && paidWrong(pkg));
  return Object.freeze([
    v.yt !== s.yt && 'yt',
    v.meta !== s.meta && 'meta',
    v.tags.join('\n') !== s.tags.join('\n') && 'tags',
    partner && 'partner',
    tidy(v.cover) !== tidy(s.cover) && 'cover',
    (tidy(v.ctaText) !== tidy(s.ctaText) || v.ctaKind !== s.ctaKind) && 'cta',
  ].filter(Boolean));
}

/** The letters YouTube counts: a tag with a space goes in quotes, and a comma stands between two tags. */
export const tagSize = (tags) => tags.reduce((n, t) => n + t.length + (t.includes(' ') ? 2 : 0), 0) + Math.max(0, tags.length - 1);

function tagProblem(tags, tag) {
  const T = BG.tags;
  if (/[<>]/.test(tag)) return T.sign;
  if (tag.length > LIMITS.tag) return T.long;
  if (tags.some((t) => t.toLowerCase() === tag.toLowerCase())) return fmt(T.twice, { tag });
  if (tags.length >= LIMITS.tags) return T.full;
  if (tagSize([...tags, tag]) > LIMITS.tagsTogether) return T.total;
  return '';
}

/** Typed or pasted text -> { tags, added, problem, left }: left = the words refused for a reason he can still fix (a double is dropped). */
export function addTags(tags, text) {
  const typed = String(text ?? '').split(/[,\n]/).map(tidy).filter(Boolean);
  const start = { tags: [...tags], added: [], problem: '', left: [] };
  const done = typed.reduce((acc, tag) => {
    const problem = tagProblem(acc.tags, tag);
    if (!problem) return { ...acc, tags: [...acc.tags, tag], added: [...acc.added, tag] };
    const double = acc.tags.some((t) => t.toLowerCase() === tag.toLowerCase());
    return { ...acc, problem: acc.problem || problem, left: double ? acc.left : [...acc.left, tag] };
  }, start);
  return Object.freeze({ tags: done.tags, added: done.added, problem: done.problem, left: done.left.join(', ') });
}

/** The text with exactly one paid line for `name` (where the first one stood, else before a last line of hashtags), or with none. */
function withPaidLine(text, name) {
  const lines = String(text).split('\n');
  const first = lines.findIndex((l) => paidName(l) !== null);
  if (first < 0) {
    if (!name) return String(text);
    const body = String(text).trimEnd().split('\n');
    const last = body.at(-1).trim();
    if (!TAG_LINE.test(last)) return [...body, '', `${PAID}${name}`].join('\n');
    const head = body.slice(0, -1).join('\n').trimEnd();
    return [head, `${PAID}${name}`, last].filter(Boolean).join('\n\n');
  }
  return lines.reduce((kept, line, i) => {
    if (paidName(line) === null) return [...kept, line];
    if (i === first && name) return [...kept, `${PAID}${name}`];
    // the blank line that stood before it goes too, when it would leave two or end the text
    const next = lines[i + 1];
    return kept.at(-1) === '' && (next === undefined || next === '') ? kept.slice(0, -1) : kept;
  }, []).join('\n');
}

function paidPatch(pkg, name) {
  const { youtube, instagram } = pkg.platforms ?? {};
  const places = [[youtube, 'description', BG.paid.description, LIMITS.description], [instagram, 'caption', BG.paid.caption, LIMITS.caption]];
  const [yt, ig] = places.map(([platform, field, where, max]) => {
    if (typeof platform?.[field] !== 'string') return { platform };
    const text = withPaidLine(platform[field], name);
    return text.length > max ? { error: fmt(BG.paid.noRoom, { where }) } : { platform: { ...platform, [field]: text } };
  });
  return yt.error || ig.error ? { error: yt.error || ig.error } : { youtube: yt.platform, instagram: ig.platform };
}

function draftError(v, changed) {
  if (changed.includes('tags') && v.tags.length > LIMITS.tags) return BG.tags.full;
  if (changed.includes('tags') && tagSize(v.tags) > LIMITS.tagsTogether) return BG.tags.total;
  if (changed.includes('partner') && v.paid) {
    if (!partnerOf(v)) return BG.paid.noName;
    if (/[<>]/.test(v.partner)) return BG.paid.sign;
  }
  if (changed.includes('cover') && !tidy(v.cover)) return BG.cover.empty;
  if (changed.includes('cover') && tidy(v.cover).length > LIMITS.cover) return BG.cover.long;
  if (changed.includes('cta') && !tidy(v.ctaText)) return BG.cta.empty;
  if (changed.includes('cta') && tidy(v.ctaText).length > LIMITS.cta) return BG.cta.long;
  return '';
}

/** { pkg, error }: a new package with only what he changed; pkg null when there is no change or it cannot be saved. */
export function buildPackage(pkg, draft = {}) {
  const changed = changes(pkg, draft);
  if (!changed.length) return { pkg: null, error: '' };
  const v = values(pkg, draft);
  const error = draftError(v, changed);
  if (error) return { pkg: null, error };
  const has = (name) => changed.includes(name);
  const paid = has('partner') ? paidPatch(pkg, partnerOf(v)) : null;
  if (paid?.error) return { pkg: null, error: paid.error };
  const youtube = paid?.youtube ?? pkg.platforms?.youtube;
  const instagram = paid?.instagram ?? pkg.platforms?.instagram;
  return {
    error: '',
    pkg: {
      ...pkg,
      platforms: {
        ...pkg.platforms,
        youtube: { ...youtube, ...(has('yt') ? { containsSyntheticMedia: v.yt } : {}), ...(has('tags') ? { tags: [...v.tags] } : {}) },
        instagram: { ...instagram, ...(has('meta') ? { isAiGenerated: v.meta } : {}) },
      },
      ...(has('partner') ? { disclosures: { ...pkg.disclosures, sponsorship: partnerOf(v) || null } } : {}),
      ...(has('cover') ? { cover: { ...pkg.cover, text: tidy(v.cover) } } : {}),
      ...(has('cta') ? { cta: { ...pkg.cta, text: tidy(v.ctaText), action: v.ctaKind || CTA_KINDS[0] } } : {}),
    },
  };
}

const postsIn = (posts, states) => posts.filter((p) => states.includes(p.state)).map((p) => p.platform);

/** The one sentence why nothing here can change now, or ''. The first three are the server's own refusal (content/store.js addVersion). */
export function lockOf({ posts = [], settled = false, stopped = false, itemState = '', left = false }) {
  const L = BG.lock;
  const unsure = postsIn(posts, ['needs_reconciliation']);
  if (unsure.length) return fmt(L.unsure, { names: listNames(unsure) });
  const sending = postsIn(posts, ['uploading', 'processing_remote']);
  if (sending.length) return fmt(L.sending, { names: listNames(sending) });
  const held = postsIn(posts, ['scheduled_remote']);
  if (held.length) return fmt(L.held, { names: listNames(held) });
  if (stopped) return L.stopped;
  if (!settled && itemState !== 'published') return '';
  const there = postsIn(posts, ['published']);
  // with a platform still to come, "already posted" would not be true for it
  return left && there.length ? fmt(L.partly, { names: listNames(there) }) : L.posted;
}

/** The platforms that already have the video. */
export const sentKeys = (states = []) => states.filter((s) => s.sent).map((s) => s.key);

/** Where this video goes or went: every platform with a post, and the ones switched on under Where. null = none, so nothing is narrowed. */
export function goesTo(states = [], rows = []) {
  const keys = [...new Set([...states.map((s) => s.key), ...rows.filter((r) => r.canPost && r.on).map((r) => r.key)])];
  return keys.length ? Object.freeze(keys) : null;
}

/** A platform that already has the video, while another still waits. */
export function partNote(states = []) {
  const sent = sentKeys(states);
  return sent.length ? fmt(BG.partly, { names: listNames(sent) }) : '';
}

/** 'The waiting posts are cancelled: YouTube. ...', or '' when no post waits. */
export function cancelLine(posts = []) {
  const waiting = [...new Set(postsIn(posts, ['pending', 'scheduled', 'missed']))];
  return waiting.length > 0 ? fmt(BG.ask.cancels, { names: listNames(waiting) }) : '';
}

/** What saving an approved video costs, line by line (a new version: the OK goes, waiting posts are cancelled). */
export function askLines({ changed = [], posts = [] }) {
  return Object.freeze([
    BG.ask.revoke,
    cancelLine(posts),
    changed.includes('cover') && BG.ask.remake,
  ].filter(Boolean));
}

/** A press that would post now: "Post it now" (its button and its yes), and "Try again" and "Send it as a new video" (the button, its yes, and doing it again). */
export const sendsNow = ({ catchKind = '', afterKind = '', open = '' }) => (catchKind
  ? catchKind !== 'no'
  : SENDS_AGAIN.includes(afterKind) || (['go', 'repeat'].includes(afterKind) && SENDS_AGAIN.includes(open)));

/** Unsaved changes hold the post button: what he sees would not be what goes out. */
export const holdFor = (action, dirty) => (dirty && !action.disabled ? Object.freeze({ ...action, disabled: true, reason: BG.holdPost, body: null }) : action);

/** The line the script says at the end to ask for something, or ''. */
export const spokenEnd = (pkg) => String([...(pkg?.scenes ?? [])].reverse().find((s) => s.role === 'cta')?.narration ?? '');
