// Post, "Before it goes out": what each platform is told, and what a change to it does. Pure and immutable: no DOM, no network.
// The limits are the package schema's (src/content/package-schema.js); the 500 letters of all tags together are YouTube's own.
import { STRINGS, fmt } from '../../strings/en.js';
import { BG } from '../../strings/en.post-details.js';
import { PLATFORM_ORDER, offeredOf } from './post.model.js';

export const LIMITS = Object.freeze({ tags: 15, tag: 60, tagsTogether: 500, partner: 120, cover: 60, cta: 120, caption: 2200, description: 4900 });
export const CTA_KINDS = Object.freeze(['follow', 'subscribe', 'comment', 'save', 'share']);
const PAID = 'Paid partnership: '; // the line src/scripting/platform.js writes into a new package
const HASHTAG_LINE = /^(#[\p{L}\p{N}_]+\s*)+$/u;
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
    partner: String(pkg?.disclosures?.sponsorship ?? ''),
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

const captionsHave = (pkg, line) => [pkg?.platforms?.instagram?.caption, pkg?.platforms?.youtube?.description]
  .filter((t) => typeof t === 'string').every((t) => t.split('\n').some((l) => l.trim() === line));

/** A partner is saved but the words the viewer reads do not say so. */
export const paidMissing = (pkg) => {
  const { partner } = savedDetails(pkg);
  return Boolean(partner) && !captionsHave(pkg, `${PAID}${partner}`);
};

const tagWords = (n) => (n === 0 ? BG.sum.noTags : n === 1 ? BG.sum.oneTag : fmt(BG.sum.manyTags, { n }));

/** { lines, warnings }: the closed slip, made from the saved values alone. on = platformsOf(). */
export function summary(pkg, on) {
  const s = savedDetails(pkg);
  const facts = aiFacts(pkg);
  const meta = listNames(on.meta);
  const lines = [
    on.youtube && fmt(BG.sum.yt, { tags: tagWords(s.tags.length), flag: s.yt ? BG.sum.ytOn : BG.sum.ytOff }),
    on.meta.length > 0 && fmt(s.meta ? BG.sum.metaOn : BG.sum.metaOff, { names: meta }),
    s.partner ? fmt(BG.sum.partner, { name: s.partner }) : BG.sum.noPartner,
  ].filter(Boolean);
  const missing = (on.youtube && !s.yt) || (on.meta.length > 0 && !s.meta);
  const notTold = on.meta.length > 0 && !s.meta && facts.parts.length > 0;
  const warnings = [
    facts.forced && missing && fmt(BG.warn.forced, { what: whatOf(facts) }),
    !facts.forced && notTold && fmt(on.meta.length > 1 ? BG.warn.metaMissingMany : BG.warn.metaMissingOne, { what: whatOf(facts), names: meta }),
    paidMissing(pkg) && BG.warn.noLine,
  ].filter(Boolean);
  return Object.freeze({ lines: Object.freeze(lines), warnings: Object.freeze(warnings) });
}

/** What the controls show: his draft over the saved values. A forced label that is on stays on. draft = only the fields he touched. */
export function values(pkg, draft = {}) {
  const s = savedDetails(pkg);
  const { forced } = aiFacts(pkg);
  return Object.freeze({
    yt: forced && s.yt ? true : draft.yt ?? s.yt,
    meta: forced && s.meta ? true : draft.meta ?? s.meta,
    tags: draft.tags ?? s.tags,
    paid: draft.paid ?? Boolean(s.partner),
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
  const partner = partnerOf(v) !== s.partner || (v.paid && !partnerOf(v)) || (Boolean(draft.writeLine) && v.paid && paidMissing(pkg));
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

/** The text with the "Paid partnership" line replaced, added (before a last line of hashtags) or, with no name, taken out. */
function withPaidLine(text, oldName, name) {
  const gone = [oldName, name].filter(Boolean).map((n) => `${PAID}${n}`);
  const all = String(text).split('\n');
  const at = all.findIndex((l) => gone.includes(l.trim()));
  const kept = all.filter((l) => !gone.includes(l.trim()));
  if (at >= 0) {
    if (name) return [...kept.slice(0, at), `${PAID}${name}`, ...kept.slice(at)].join('\n');
    // the blank line that stood before it goes too, when it would leave two or end the text
    const spare = at > 0 && kept[at - 1] === '' && (at === kept.length || kept[at] === '');
    return (spare ? [...kept.slice(0, at - 1), ...kept.slice(at)] : kept).join('\n');
  }
  if (!name) return String(text);
  const body = String(text).trimEnd().split('\n');
  const last = body.at(-1).trim();
  if (!HASHTAG_LINE.test(last)) return [...body, '', `${PAID}${name}`].join('\n');
  const head = body.slice(0, -1).join('\n').trimEnd();
  return [head, `${PAID}${name}`, last].filter(Boolean).join('\n\n');
}

function paidPatch(pkg, name) {
  const old = savedDetails(pkg).partner;
  const { youtube, instagram } = pkg.platforms ?? {};
  const places = [[youtube, 'description', BG.paid.description, LIMITS.description], [instagram, 'caption', BG.paid.caption, LIMITS.caption]];
  const [yt, ig] = places.map(([platform, field, where, max]) => {
    if (typeof platform?.[field] !== 'string') return { platform };
    const text = withPaidLine(platform[field], old, name);
    return text.length > max ? { error: fmt(BG.paid.noRoom, { where }) } : { platform: { ...platform, [field]: text } };
  });
  return yt.error || ig.error ? { error: yt.error || ig.error } : { youtube: yt.platform, instagram: ig.platform };
}

function draftError(v, changed) {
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
export function lockOf({ posts = [], settled = false, stopped = false, itemState = '' }) {
  const L = BG.lock;
  const unsure = postsIn(posts, ['needs_reconciliation']);
  if (unsure.length) return fmt(L.unsure, { names: listNames(unsure) });
  const sending = postsIn(posts, ['uploading', 'processing_remote']);
  if (sending.length) return fmt(L.sending, { names: listNames(sending) });
  const held = postsIn(posts, ['scheduled_remote']);
  if (held.length) return fmt(L.held, { names: listNames(held) });
  if (stopped) return L.stopped;
  return settled || itemState === 'published' ? L.posted : '';
}

/** A platform that already has the video, while another still waits. */
export function partNote(states = []) {
  const sent = states.filter((s) => s.sent).map((s) => s.key);
  return sent.length ? fmt(sent.length > 1 ? BG.partMany : BG.partOne, { names: listNames(sent) }) : '';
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

/** Unsaved changes hold the post button: what he sees would not be what goes out. */
export const holdFor = (action, dirty) => (dirty && !action.disabled ? Object.freeze({ ...action, disabled: true, reason: BG.holdPost, body: null }) : action);

/** The line the script says at the end to ask for something, or ''. */
export const spokenEnd = (pkg) => String([...(pkg?.scenes ?? [])].reverse().find((s) => s.role === 'cta')?.narration ?? '');
