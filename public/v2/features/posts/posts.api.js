// R4-V2 P6-B1: Image posts data and rules. loadList / loadDetail read through the shared query (deduped, aborted when the route changes);
// everything else here is PURE: it turns the server's rows into the page models that list.view.js and detail.view.js draw, and holds the
// rules the page enforces before the server does (4 to 9 slides, the cover stays first, caption 2,100 / 2,200, 5 hashtags). The numbers are
// the ones in src/imageposts/spec.js (test/v2-posts-logic.test.js reads that file, so a change there fails the test). Pure at import:
// no DOM, no network; the real api is looked up on first use, so this file runs under node --test. Endpoints: src/web/api-imageposts.js.
import { query, invalidate } from '../../core/query.js';
import { lazyApi } from '../../core/jobs.js';
import { whereToFix } from '../../shared/where-to-fix.js';
import { STRINGS } from '../../strings/en.js';
import { TECHNICAL_MAX, plainReason } from './plain-reason.js';
import { NAME, notConfirmedLine, publishWords } from './publish-words.js';
import { importedOf } from './imported.js';
import { designOf, designStatus } from './posts.design.js';

export { plainReason };

const T = STRINGS.posts;
const fmt = (template, vars = {}) => String(template).replace(/\{(\w+)\}/g, (whole, key) => (key in vars ? String(vars[key]) : whole));
const plural = (n, forms) => fmt(forms[n === 1 ? 'one' : 'other'], { n });
const LIST = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });

export const LIMITS = Object.freeze({
  slidesMin: 4, slidesMax: 9, hashtagsMax: 5, captionMax: 2100, captionWithTagsMax: 2200, instagramPicturesMin: 2, instagramPicturesMax: 10,
  technicalMax: TECHNICAL_MAX,
  listCap: 60, // GET /api/image-posts returns at most this many (api-imageposts.js: limit 60)
});

// ---------- endpoints (verb + path, one table) ----------
export const ENDPOINTS = Object.freeze({
  list: ['GET', () => '/api/image-posts'],
  options: ['GET', () => '/api/image-posts/options'],
  create: ['POST', () => '/api/image-posts'],
  get: ['GET', (id) => `/api/image-posts/${id}`],
  hook: ['POST', (id) => `/api/image-posts/${id}/hook`],
  moveSlide: ['POST', (id) => `/api/image-posts/${id}/slides/move`],
  duplicateSlide: ['POST', (id) => `/api/image-posts/${id}/slides/duplicate`],
  removeCopy: ['POST', (id) => `/api/image-posts/${id}/slides/remove-copy`], // the Undo of a copy: the server removes it only if it still has an identical twin
  slides: ['PUT', (id) => `/api/image-posts/${id}/slides`],
  caption: ['PUT', (id) => `/api/image-posts/${id}/caption`],
  rewrite: ['POST', (id) => `/api/image-posts/${id}/rewrite`],
  approve: ['POST', (id) => `/api/image-posts/${id}/approve`],
  reject: ['POST', (id) => `/api/image-posts/${id}/reject`],
  publish: ['POST', (id) => `/api/image-posts/${id}/publish`],
  publishFacebook: ['POST', (id) => `/api/image-posts/${id}/publish-facebook`],
  sendFacebookAgain: ['POST', (id) => `/api/image-posts/${id}/send-facebook-again`], // only after his confirm step: { confirm: true, sentAt }
  publishAll: ['POST', (id) => `/api/image-posts/${id}/publish-all`],
  posted: ['POST', (id) => `/api/image-posts/${id}/posted`],
  copyToTemplate: ['POST', (id) => `/api/image-posts/${id}/copy-to-template`], // an imported design is never edited: this makes an editable copy
  runChecks: ['POST', (id) => `/api/image-posts/${id}/run-checks`], // queues the checks of an imported design again
  undo: ['POST', (id) => `/api/image-posts/${id}/undo`], // design tools: take back the last change; the body names the version he sees
  single: ['POST', (id) => `/api/image-posts/${id}/single`], // design tools: one picture from one slide, as a new post
  exportSingle: ['POST', (id) => `/api/image-posts/${id}/export-single`], // design tools: save the approved single in a folder
});

export function endpoint(name, id = '') {
  const row = ENDPOINTS[name];
  if (!row) throw new TypeError(`posts: unknown endpoint "${String(name)}"`);
  return { method: row[0], path: row[1](encodeURIComponent(String(id))) };
}

// ---------- states, groups, filters ----------
const STATE_KEY = Object.freeze({ generating: 'making', review: 'review', approved: 'approved', publishing: 'publishing', published: 'published', failed: 'failed', rejected: 'rejected' });
const GROUP = Object.freeze({ review: 'review', approved: 'approved', publishing: 'approved', published: 'published', failed: 'failed' });
export const FILTERS = Object.freeze(['all', 'review', 'approved', 'published', 'failed']);

/** One word-key per server state; a state this file does not know is 'other' (shown as written, never dropped). */
export const stateKey = (state) => STATE_KEY[state] ?? 'other';
/** The filter a state belongs to. Being made and Rejected are in All only. */
export const groupOf = (state) => GROUP[state] ?? null;
export const parseFilter = (value) => (FILTERS.includes(value) ? value : 'all');

// ---------- the list ----------
const OWN_FILE = /^\/files\/[\w.%~/-]+$/;
export const ownFile = (src) => typeof src === 'string' && OWN_FILE.test(src) && !src.includes('..');
const SAFE_LINK = /^https:\/\/[^\s"'<>]+$/;
export const safeLink = (url) => (typeof url === 'string' && SAFE_LINK.test(url) ? url : null);
const HINGLISH = new Set(['hai', 'hain', 'ye', 'yeh', 'jo', 'aap', 'nahi', 'kya', 'kaise', 'mein', 'aur', 'liye', 'karo', 'karna', 'sahi', 'galti', 'roz', 'apna', 'tum', 'bhi', 'toh', 'kaam', 'ke', 'ki']); // hinglish-ok: words used only to detect Hinglish text, for its lang attribute

/** 'hi' for Devanagari, 'hi-Latn' for a title with two or more Hinglish words, else null (the lang attribute for screen readers). */
export function langOf(text) {
  const s = String(text ?? '');
  if (/[ऀ-ॿ]/.test(s)) return 'hi';
  const hits = s.toLowerCase().split(/[^a-z]+/).filter((w) => HINGLISH.has(w)).length;
  return hits >= 2 ? 'hi-Latn' : null;
}

function postedOn(r) {
  return [r.igPostedAt && 'instagram', r.fbPostedAt && 'facebook', r.ytPostedAt && 'youtube'].filter(Boolean);
}

function cardOf(r) {
  const words = publishWords(r);
  return Object.freeze({
    id: String(r.id), href: `#/posts/${encodeURIComponent(r.id)}`, title: String(r.title ?? ''), lang: langOf(r.title), kind: r.kind, template: r.template ?? 'classic',
    state: r.state, key: stateKey(r.state), tag: words.tag ?? stateKey(r.state), partial: words.partial, line: words.line, slideCount: Number(r.slides) || 0, images: (Array.isArray(r.slideImages) ? r.slideImages : []).filter(ownFile).slice(0, 2),
    postedOn: postedOn(r), reason: r.state === 'failed' ? plainReason(r.lastError) : null,
    ...(r.shape ? { shape: r.shape } : {}), ...(typeof r.madeFrom?.postId === 'string' ? { madeFrom: { postId: r.madeFrom.postId, title: String(r.madeFrom.title ?? '') } } : {}), // single or guide, and the post a single came from (design tools)
  });
}

export const postsNeedYou = (rows) => (Array.isArray(rows) ? rows.filter((r) => r.state === 'review').length : 0);

/** The list page model. Every number comes from the rows: a filter count is the length of the list it shows. */
export function buildList(rows, { filter = 'all', limit = Infinity } = {}) {
  const all = Array.isArray(rows) ? rows : [];
  const counts = { all: all.length, review: 0, approved: 0, published: 0, failed: 0 };
  for (const r of all) { const g = groupOf(r.state); if (g) counts[g] += 1; }
  const f = parseFilter(filter);
  const shown = f === 'all' ? all : all.filter((r) => groupOf(r.state) === f);
  return Object.freeze({ filter: f, total: all.length, capped: all.length >= LIMITS.listCap, counts: Object.freeze(counts), needsYou: counts.review, cards: Object.freeze(shown.slice(0, limit).map(cardOf)), hidden: Math.max(0, shown.length - limit), empty: all.length === 0 });
}

/** J / K: the next selection in a list of `count` posts. -1 = nothing selected yet. It stops at both ends. */
export function moveSelection(index, key, count) {
  if (!(count > 0)) return -1;
  const k = String(key).toLowerCase();
  if (k === 'j') return Math.min(count - 1, index + 1);
  if (k === 'k') return Math.max(0, index - 1);
  return index;
}

// ---------- slides ----------
const FIELD_ORDER = Object.freeze(['badge', 'headline', 'hook', 'sub', 'heading', 'body', 'items', 'steps', 'label', 'prompt', 'note', 'value', 'beforeLabel', 'before', 'afterLabel', 'after',
  'caption', 'credit', 'options', 'statement', 'quote', 'truthLabel', 'truth', 'word', 'kicker', 'name', 'tag', 'why', 'text', 'points', 'teaser']);
const MULTILINE = new Set(['body', 'prompt', 'items', 'steps', 'before', 'after', 'options', 'quote', 'truth', 'statement', 'why', 'text', 'points']);
// The limits spec.js sets, only where one key has ONE limit (a key with different limits on different slide types gets none: the server checks).
const MAX = Object.freeze({ 'cover.hook': 80, 'cover.sub': 110, 'cover.badge': 18, 'point.heading': 60, 'point.body': 240, 'prompt.prompt': 320, '*.teaser': 24, '*.heading': 60 });
const isText = (v) => typeof v === 'string' || v === null || (Array.isArray(v) && v.every((x) => typeof x === 'string'));

/** The text lines of a slide he can edit: [{ key, label, multiline, list, max }]. Ids, photos and nested parts are not text and are not listed. */
export function slideFields(slide) {
  return FIELD_ORDER.filter((key) => key in slide && isText(slide[key])).map((key) => Object.freeze({
    key, label: T.slide.fields[key], multiline: MULTILINE.has(key), list: Array.isArray(slide[key]), max: MAX[`${slide.type}.${key}`] ?? MAX[`*.${key}`] ?? null,
  }));
}

const clean = (v) => String(v ?? '').trim() || null;

/** New slides with the text of slide `index` replaced. The input is not changed; only listed text keys are written. */
export function editSlide(slides, index, values) {
  const at = slides[index];
  if (!at) return slides;
  const next = { ...at };
  for (const f of slideFields(at)) {
    if (!(f.key in values)) continue;
    next[f.key] = f.list ? String(values[f.key] ?? '').split('\n').map((x) => x.trim()).filter(Boolean) : clean(values[f.key]);
  }
  return slides.map((s, i) => (i === index ? next : s));
}

/** Every slide with the unsaved text he typed ({ <index>: { <key>: text } }) applied. The input is not changed. */
export const applyDrafts = (slides, drafts = {}) => Object.entries(drafts).reduce((acc, [i, values]) => editSlide(acc, Number(i), values), slides);

// The looks that need their slides in a fixed order or number (spec.js templateIssues, in his words): the quiz answer is second, the three rank slides
// count down right after the cover, a Mistake post has one wrong then one right example. The server refuses with the same sentences (edits.js).
const PINNED = Object.freeze({ quiz: ['answer'], top3: ['rank'], mistake: ['example'] });
const swapBlocked = (template, a, b) => (template === 'quiz' && (a.type === 'answer' || b.type === 'answer'))
  || (template === 'top3' && (a.type === 'rank' || b.type === 'rank'))
  || (template === 'mistake' && a.type === 'example' && b.type === 'example');
const yes = Object.freeze({ ok: true, reason: null });
const no = (reason) => Object.freeze({ ok: false, reason });

/** Move the slide at `i` one place (step -1 up, +1 down): { ok, reason }. Moving is swapping with the neighbour. */
function moveRule(slides, i, step, template) {
  const last = slides.length - 1;
  if (i === 0 || i === last) return no(T.slide.locked);
  const j = i + step;
  if (j <= 0) return no(T.slide.firstStays);
  if (j >= last) return no(T.slide.lastStays);
  return swapBlocked(template, slides[i], slides[j]) ? no(T.slide.pins.move[template]) : yes;
}

function copyRule(slides, i, template) {
  if (i === 0 || i === slides.length - 1) return no(T.slide.copyEnds);
  if (PINNED[template]?.includes(slides[i].type)) return no(T.slide.pins.copy[template]);
  return slides.length >= LIMITS.slidesMax ? no(fmt(T.slide.atMax, { max: LIMITS.slidesMax })) : yes;
}

/**
 * Per slide: { index, locked, canRemove, reason, up, down, copy }. The cover stays first, the call to action last, only his own photo or screenshot
 * slides go (never below 4); up, down and copy are { ok, reason } for Move slide up / down and Duplicate (4 to 9 slides, the look's order).
 */
export function slideRules(slides, template = null) {
  const last = slides.length - 1;
  return slides.map((s, index) => {
    const locked = (index === 0 && s.type === 'cover') || (index === last && s.type === 'cta');
    const moves = { up: moveRule(slides, index, -1, template), down: moveRule(slides, index, 1, template), copy: copyRule(slides, index, template) };
    if (locked) return Object.freeze({ index, locked, canRemove: false, reason: T.slide.locked, ...moves });
    if (s.type !== 'shot') return Object.freeze({ index, locked, canRemove: false, reason: T.slide.onlyPhoto, ...moves });
    if (slides.length <= LIMITS.slidesMin) return Object.freeze({ index, locked, canRemove: false, reason: fmt(T.slide.atMin, { min: LIMITS.slidesMin }), ...moves });
    return Object.freeze({ index, locked, canRemove: true, reason: null, ...moves });
  });
}

export function canAddSlide(slides) {
  return slides.length >= LIMITS.slidesMax ? { ok: false, reason: fmt(T.slide.atMax, { max: LIMITS.slidesMax }) } : { ok: true, reason: null };
}

export const removeSlide = (slides, index) => (slideRules(slides)[index]?.canRemove ? slides.filter((_, i) => i !== index) : slides);

// ---------- caption and hashtags ----------
/** chars = caption; withTags = caption, a blank line, the hashtags (what Instagram counts). */
export function captionCounts({ caption = '', hashtags = [] } = {}) {
  const chars = String(caption).length;
  const tags = hashtags.length;
  const withTags = tags ? chars + 2 + hashtags.join(' ').length : chars;
  return Object.freeze({ chars, tags, withTags, overCaption: chars > LIMITS.captionMax, overInstagram: withTags > LIMITS.captionWithTagsMax, tagsFull: tags >= LIMITS.hashtagsMax });
}

const TAG_BODY = /^[\p{L}\p{N}_][\p{L}\p{M}\p{N}_]{1,39}$/u;

/** { tags } with the new hashtag at the end, or { tags (unchanged), error }. The same rules as spec.js: letters, digits or _, 2 to 40, five at most. */
export function addTag(tags, input) {
  if (tags.length >= LIMITS.hashtagsMax) return { tags, error: fmt(T.caption.atMax, { max: LIMITS.hashtagsMax }) };
  const body = String(input ?? '').trim().replace(/^#+/, '');
  if (!TAG_BODY.test(body)) return { tags, error: T.caption.tagBad };
  const tag = `#${body}`;
  if (tags.some((t) => t.toLowerCase() === tag.toLowerCase())) return { tags, error: T.caption.tagSame };
  return { tags: [...tags, tag] };
}

export const removeTag = (tags, tag) => tags.filter((t) => t !== tag);

/**
 * What he typed and has not saved: { slides: how many slides have changed text, caption: caption or hashtags changed, count }. Typing the saved text
 * back is not a change. While count > 0 the page does not approve or publish (the server would act on the OLD text).
 */
export function unsavedChanges(m, ui = {}) {
  const slides = Object.entries(ui.drafts ?? {}).filter(([i, values]) => Object.entries(values).some(([key, v]) => v !== m.slides[Number(i)]?.values?.[key])).length;
  const c = ui.caption;
  const caption = Boolean(c) && (c.text !== m.caption.text || c.tags.join(' ') !== m.caption.tags.join(' ') || (c.alt !== undefined && c.alt !== m.design?.altText));
  return { slides, caption, count: slides + (caption ? 1 : 0) };
}

/** An approved post goes back to Your turn when anything on it is edited (store.js updateCaption / updateSpec). */
export const afterEdit = (state) => (state === 'approved' ? 'review' : state);

// ---------- templates ----------
const TEMPLATE_IDS = Object.freeze(['auto', 'newsroom', 'breaking', 'chat', 'quiz', 'mistake', 'top3', 'classic']);

/** The picker: Auto + the 6 templates with English names. `info` = options.templates ([{ id, kinds }]); a template that does not suit the kind is off with the reason. */
export function templateChoices({ kind, current, info }) {
  const now = current ?? 'auto';
  return TEMPLATE_IDS.map((id) => {
    const kinds = info?.find((t) => t.id === id)?.kinds;
    const disabled = id !== 'auto' && Array.isArray(kinds) && !kinds.includes(kind);
    return Object.freeze({ id, name: T.templates[id].name, help: T.templates[id].help, disabled, reason: disabled ? fmt(T.templateNotFor, { kind: T.kinds[kind] ?? kind }) : null, checked: id === now });
  });
}

// ---------- the post page ----------
const EDITABLE = new Set(['review', 'approved']);
const plain = (s) => String(s ?? '').replace(/\*/g, '');
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The current text of each editable key as the form shows it (a list is one item per line). */
const valuesOf = (slide) => Object.fromEntries(slideFields(slide).map((f) => [f.key, f.list ? slide[f.key].join('\n') : (slide[f.key] ?? '')]));

function slidesOf(d) {
  const specSlides = Array.isArray(d.spec?.slides) ? d.spec.slides : [];
  const files = Array.isArray(d.slideFiles) ? d.slideFiles : [];
  const rules = slideRules(specSlides, d.template);
  return specSlides.map((s, i) => {
    const lines = (Array.isArray(d.slideText?.[i]) ? d.slideText[i] : []).map(plain).filter(Boolean);
    const image = [files[i]?.jpg, files[i]?.png].find(ownFile) ?? null;
    return Object.freeze({
      index: i, n: i + 1, slideId: s.id ?? `legacy-${i + 1}`, type: s.type, isCover: i === 0 && s.type === 'cover', isLast: i === specSlides.length - 1, image, lines,
      label: fmt(T.detail.slideLabel, { i: i + 1, n: specSlides.length, text: clip(lines.slice(0, 2).join('. '), 160) }), canRemove: rules[i].canRemove, locked: rules[i].locked, reason: rules[i].reason, moves: { up: rules[i].up, down: rules[i].down, copy: rules[i].copy }, fields: slideFields(s), values: valuesOf(s),
    });
  });
}

function whereOf(d) {
  const ig = d.instagram ?? {};
  const fb = d.facebook ?? {};
  const pictures = plural(Array.isArray(d.slideFiles) ? d.slideFiles.length : 0, T.pictures);
  const { unconfirmed } = publishWords(d);
  const look = (k, halfSent) => (unconfirmed.includes(k) ? { warning: notConfirmedLine([k]), halfSent: false } : { warning: null, halfSent });
  return Object.freeze({
    pictures,
    instagram: { ready: Boolean(ig.ready), missing: ig.missing ?? [], via: ig.via ?? null, posted: Boolean(d.igPostedAt || d.igUrl), url: safeLink(d.igUrl), ...look('instagram', Boolean(d.igState?.published && !(d.igPostedAt || d.igUrl))) },
    facebook: { ready: Boolean(fb.ready), missing: fb.missing ?? [], page: fb.page ?? null, posted: Boolean(d.fbPostedAt || d.fbUrl), url: safeLink(d.fbUrl), sendAgain: d.facebookSendAgain ?? null, ...look('facebook', Boolean(d.fbState?.sent && !d.fbState?.published)) },
    youtube: { posted: Boolean(d.ytPostedAt || d.ytUrl), url: safeLink(d.ytUrl) },
  });
}

/** What the status box says and which ONE button it has. key picks the words in strings.posts.status. */
function statusOf(d, where) {
  const words = publishWords(d);
  const status = stateStatus(d, where, words);
  // Unconfirmed wins over every state's own words: look at the profile first, with the saved note as it is.
  return words.warning ? Object.freeze({ ...status, tag: words.tag, tone: 'fix', line: `${words.warning}.`, sub: words.checkNotes.join(' '), technical: null }) : status;
}

function stateStatus(d, where, words) {
  const job = d.job ?? null;
  const reason = plainReason(d.lastError);
  const pick = (key, extra = {}) => {
    const s = T.status[key];
    const out = { key, tag: stateKey(d.state), tone: 'accent', line: s.line, sub: s.sub, primary: null, error: null, ...extra };
    return Object.freeze({ ...out, technical: (out.error && !saved) || key === 'failed' ? reason?.technical ?? null : null }); // raw text only behind Technical details
  };
  // A publish attempt's saved note is shown as it is, never in the AI-job wording; other errors in plain words.
  const saved = words.otherNotes.join(' ');
  const why = saved || (words.warning ? '' : reason?.plain);
  const error = why ? fmt(T.status.lastError, { why }) : null;
  switch (d.state) {
    case 'generating': return job ? pick('making', { tone: 'app' }) : pick('interrupted', { tone: 'fix', primary: { label: T.status.interrupted.button, action: 'rewrite' } });
    case 'review': return pick('review', { tone: 'wait', primary: { label: T.status.review.button, action: 'approve', busy: Boolean(job) }, error });
    case 'approved': {
      if (!where.instagram.ready) return pick('approvedNoInstagram', { error });
      const bothReady = where.instagram.ready && where.facebook.ready && !where.facebook.posted;
      return pick('approved', { sub: fmt(T.status.approved.sub, { pictures: where.pictures }), primary: { label: bothReady ? T.status.approved.buttonAll : T.status.approved.button, action: bothReady ? 'publish-all' : 'publish', busy: Boolean(job) }, error });
    }
    case 'publishing': return job ? pick('publishing', { tone: 'app' }) : pick('publishingStopped', { tone: 'fix', primary: { label: T.status.publishingStopped.button, action: 'publish', busy: false }, error });
    case 'published': {
      if (words.partial) return pick('published', { tag: 'partial', tone: 'done', line: `${words.partial}.`, error });
      const names = ['instagram', 'facebook', 'youtube'].filter((k) => where[k].posted).map((k) => NAME[k]);
      return pick('published', { tone: 'done', line: names.length ? fmt(T.status.published.line, { names: LIST.format(names) }) : T.status.publishedNone });
    }
    case 'failed': return pick('failed', { tone: 'fix', line: fmt(T.status.failed.line, { why: reason?.plain ?? T.reasons.other }), primary: { label: T.status.failed.button, action: 'rewrite' } });
    case 'rejected': return pick('rejected', { tone: 'fix' });
    default: return pick('review', { line: String(d.state ?? ''), sub: '' });
  }
}

/** The whole post page as data. `options` = GET /api/image-posts/options (or null). */
export function buildDetail(d, { options = null } = {}) {
  const slides = slidesOf(d);
  const imported = importedOf(d, { on: typeof d.undoSteps === 'number' }); // the server sends undoSteps only while the design tools are on
  const editable = EDITABLE.has(d.state) && !imported;
  const where = whereOf(d);
  const design = designOf(d, { ownFile });
  const caption = { text: d.spec?.caption ?? '', tags: [...(d.spec?.hashtags ?? [])] };
  const template = d.template ?? 'classic';
  return Object.freeze({
    id: String(d.id), title: String(d.title ?? ''), lang: langOf(d.title), kind: d.kind, kindLabel: T.kinds[d.kind] ?? String(d.kind), template, templateName: T.templates[template]?.name ?? template,
    state: d.state, stateKey: stateKey(d.state), editable, imported, busy: Boolean(d.job), job: d.job ?? null, createdAt: d.createdAt,
    slides, limits: { count: slides.length, min: LIMITS.slidesMin, max: LIMITS.slidesMax, atMin: slides.length <= LIMITS.slidesMin, atMax: slides.length >= LIMITS.slidesMax },
    status: designStatus(statusOf(d, where), d, design), where, design,
    caption: { ...caption, counts: captionCounts({ caption: caption.text, hashtags: caption.tags }) },
    value: d.value ? { passed: d.value.passed, total: d.value.total, items: d.value.items ?? [] } : null,
    issues: Array.isArray(d.renderIssues) ? d.renderIssues : [],
    hooks: editable && !d.job && Array.isArray(d.spec?.hookOptions) ? d.spec.hookOptions.map(String) : [],
    currentHook: plain(d.spec?.slides?.[0]?.hook),
    templates: templateChoices({ kind: d.kind, current: template, info: options?.templates ?? null }),
    evidence: (Array.isArray(d.evidence) ? d.evidence : []).map((e) => ({ title: String(e.title ?? ''), publisher: String(e.publisher ?? ''), url: safeLink(e.url) })),
    downloads: slides.filter((s) => s.image).map((s) => ({ n: s.n, href: s.image })),
  });
}

// ---------- loading and writing ----------
const LIST_TTL_MS = 2_000;
const OPTIONS_TTL_MS = 60_000;
export const POSTS_LIST_KEY = 'posts:list';

async function soft(promise, fallback) {
  try { return await promise; } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return fallback;
  }
}

/** The list rows and the options (templates). The rows are required; the options may fail without blanking the page. deps: ask, api. */
export async function loadList({ ask = query, api = lazyApi } = {}) {
  const get = (name) => { const { method, path } = endpoint(name); return () => api(method, path); };
  const [rows, options] = await Promise.all([ask(POSTS_LIST_KEY, get('list'), { ttl: LIST_TTL_MS }), soft(ask('posts:options', get('options'), { ttl: OPTIONS_TTL_MS }), null)]);
  return { rows: Array.isArray(rows) ? rows : [], options };
}

/** One post and the options. Never kept (ttl 0): a post changes while the app draws it. */
export async function loadDetail(id, { ask = query, api = lazyApi } = {}) {
  const { method, path } = endpoint('get', id);
  const [post, options] = await Promise.all([
    ask(['posts:detail', id], () => api(method, path), { ttl: 0 }),
    soft(ask('posts:options', () => api('GET', endpoint('options').path), { ttl: OPTIONS_TTL_MS }), null),
  ]);
  return { post, options };
}

/** One write. Drops the kept list so the next read is fresh. Resolves to the server's answer; rejects with its message. */
export async function send(name, id, body, { api = lazyApi, drop = invalidate } = {}) {
  const { method, path } = endpoint(name, id);
  const result = await api(method, path, body);
  drop(POSTS_LIST_KEY);
  return result;
}

/** A sentence for an error from the server: its message, then its hint. */
export function whyText(err) {
  const message = whereToFix(String(err?.message ?? '')).text.trim();
  const hint = whereToFix(String(err?.hint ?? '')).text.trim();
  return [message, hint].filter(Boolean).join(' ') || T.actions.unknown;
}
