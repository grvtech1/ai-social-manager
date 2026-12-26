// Image posts (Instagram carousel, YouTube image post): what one post is made of, checked before
// anything is drawn or stored. Slides are READ, not heard: one idea per slide, short lines, and a
// news fact always carries the source it came from.
import { z } from 'zod';
import { ICON_NAMES } from './icons.js';
import { TEMPLATE_IDS, TEMPLATE_RULES } from './templates/rules.js';
import { isLogoId } from './logos.js';
import { hookChoiceSchema } from '../content/hook-answer.js';

export { TEMPLATE_IDS };
export const IMAGE_POST_KINDS = Object.freeze(['news', 'daily', 'work']);
export const MIN_SLIDES = 4;
export const MAX_SLIDES = 9;                 // the AI writes up to 8; one more for his own screenshot (YouTube takes 10)
export const MAX_HASHTAGS = 5;
const CAPTION_MAX = 2100;                    // Instagram allows 2,200 with the hashtags; these leave room for them

// The slide fonts (Inter, Noto Sans Devanagari) have no emoji: an emoji would be drawn as an empty box.
const EMOJI = /\p{Extended_Pictographic}/u;
// a link with its scheme or www, or a bare web address with a path ("free-gpt.com/offer")
const LINK = /(https?:\/\/|www\.|\b[\w-]+\.(com|net|org|io|ai|in|co|app|dev|xyz|info|me|ly|gg|site|online|shop|link|top|biz|us|uk)\/)/i;
const CONTROL = /[\u0000-\u001F\u007F]/;
// Invisible or broken characters: C1 controls, zero-width and direction overrides (they can hide or reverse text the
// owner reviews), and non-characters / lone surrogates (the slide renderer refuses them and the post fails).
const HIDDEN = /[\u0080-\u009F​-‏‪-‮⁦-⁩﻿￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

const slideLine = (max) => z.string().trim().min(1).max(max)
  .refine((s) => !CONTROL.test(s), 'contains a control character')
  .refine((s) => !HIDDEN.test(s), 'contains an invisible or broken character (zero-width, direction override)')
  .refine((s) => !EMOJI.test(s), 'contains an emoji (the slide font cannot draw it)')
  .refine((s) => !LINK.test(s), 'contains a link (links do not work on an image; sources go in the caption)');
const optLine = (max) => slideLine(max).nullish();
/** True when a line passes the slide rules above (hooks, a photo search, a credit checked before they reach a post). */
export const slideLineOk = (text, max) => slideLine(max).safeParse(text).success;
const sourceIds = z.array(z.string().regex(/^s\d{1,2}$/)).max(10).default([]);
// A real icon from the app's own set (src/imageposts/icons.js); none = the slide picks one from its words.
const icon = z.enum(ICON_NAMES).nullish();
const assetId = z.string().regex(/^ast_[0-9a-z]{6,40}$/);
// Templates end a slide with a short line that makes people swipe ("Ye hua kaise? →"); classic slides do not show it.
const teaser = optLine(24);
// A real photo with its credit line, drawn on the slide (Wikimedia and other free licences require it).
const credited = z.object({ assetId, credit: slideLine(90) });
// A slide's own id, given by the app (src/imageposts/document.js, never the AI): it stays with the slide when it moves.
const slideId = z.string().regex(/^sl_[0-9a-z]{6,40}$/);

const SLIDE_VARIANTS = [
  z.object({
    type: z.literal('cover'), badge: slideLine(18), hook: slideLine(80), sub: optLine(110), icon,
    // template covers: the answers to guess (quiz), the message the reader got (chat, galti vs sahi), a real photo and
    // the person the news is about (breaking)
    options: z.array(slideLine(14)).min(2).max(4).nullish(),
    context: z.object({ type: z.enum(['chat', 'email']), from: slideLine(28), role: optLine(24), subject: optLine(50), text: slideLine(170), label: optLine(12) }).nullish(),
    photo: credited.nullish(), person: credited.nullish(),
  }),
  z.object({ type: z.literal('point'), heading: slideLine(60), body: slideLine(240), sourceIds, icon, teaser }),
  z.object({ type: z.literal('list'), heading: slideLine(60), items: z.array(slideLine(80)).min(2).max(4), sourceIds, icon, icons: z.array(z.enum(ICON_NAMES)).max(4).nullish(), teaser }),
  z.object({ type: z.literal('steps'), heading: slideLine(60), steps: z.array(slideLine(70)).min(2).max(4), icon, teaser }),
  z.object({ type: z.literal('prompt'), label: slideLine(40), prompt: slideLine(320), note: optLine(100), icon, teaser }),
  z.object({ type: z.literal('stat'), value: slideLine(14), label: slideLine(100), sourceIds, icon, teaser }),
  z.object({ type: z.literal('compare'), heading: optLine(60), beforeLabel: optLine(20), before: slideLine(110), afterLabel: optLine(20), after: slideLine(110), teaser }),
  // A comparison: up to 4 columns (e.g. models) and up to 6 rows, each row a label and one short cell per column.
  z.object({
    type: z.literal('table'), heading: slideLine(60), columns: z.array(slideLine(14)).min(1).max(4),
    rows: z.array(z.object({ label: slideLine(28), cells: z.array(slideLine(18)).min(1).max(4) })).min(2).max(6),
    note: optLine(120), sourceIds, icon, teaser,
  }),
  // A real screenshot or photo he adds (the AI never makes one): the picture is an asset of the app, found by its id.
  // A photo carries its credit line (the licence asks for it on the picture).
  z.object({ type: z.literal('shot'), assetId, heading: optLine(60), caption: optLine(200), credit: optLine(90), sourceIds, teaser }),
  z.object({ type: z.literal('cta'), headline: slideLine(60), sub: optLine(100) }),
  // ---- template slides (see templates/rules.js for which template draws which) ----
  // Breaking: what happened, in order; the turning point is the key event.
  z.object({
    type: z.literal('timeline'), heading: slideLine(40), sourceIds, teaser,
    events: z.array(z.object({ when: slideLine(16), text: slideLine(80), key: z.boolean().nullish() })).min(3).max(4),
  }),
  // Breaking: what someone said or claimed, then what is true (or what it means).
  z.object({ type: z.literal('quote'), heading: slideLine(40), context: optLine(48), quote: slideLine(150), truthLabel: optLine(14), truth: slideLine(150), sourceIds, teaser }),
  // Breaking: the takeaway, with 2-3 things to avoid (dont), to do (do) or to know (info).
  z.object({ type: z.literal('lesson'), heading: slideLine(40), statement: slideLine(90), items: z.array(slideLine(48)).min(2).max(3), tone: z.enum(['do', 'dont', 'info']).default('dont'), sourceIds, teaser }),
  // Chat: a few messages in a chat screen, a stamp saying how it went.
  z.object({
    type: z.literal('chat'), note: optLine(64), teaser,
    messages: z.array(z.object({ from: z.enum(['in', 'out']), text: slideLine(170), time: optLine(10) })).min(1).max(3),
    stamp: z.object({ text: slideLine(18), tone: z.enum(['bad', 'good']) }).nullish(),
  }),
  // Quiz: the right answer (a letter of the cover's options) in big, and why.
  z.object({ type: z.literal('answer'), answer: z.enum(['A', 'B', 'C', 'D']), word: slideLine(10), body: slideLine(200), sourceIds, teaser }),
  // Galti vs Sahi: a reply with its *marked* parts (mistakes or good parts) and why, one point per mark.
  z.object({ type: z.literal('example'), tone: z.enum(['bad', 'good']), label: slideLine(36), text: slideLine(260), points: z.array(slideLine(46)).min(2).max(3), teaser }),
  // Top 3: one ranked pick per slide, counting down.
  z.object({ type: z.literal('rank'), rank: z.number().int().min(1).max(3), kicker: slideLine(40), name: slideLine(26), tag: optLine(40), why: slideLine(110), sourceIds, teaser }),
];
const slideSchema = z.discriminatedUnion('type', SLIDE_VARIANTS.map((o) => o.extend({ id: slideId.optional() })));

const sourceSchema = z.object({
  id: z.string().regex(/^s\d{1,2}$/),
  url: z.string().url().refine((u) => /^https:\/\//i.test(u), 'must be an https link'),
  publisher: z.string().trim().min(1).max(80),
  title: z.string().trim().min(1).max(200),
  publishedAt: z.string().nullish(),
  evidenceId: z.string().nullish(),
});

const hashtag = z.string().trim().transform((s) => s.replace(/^#+/, ''))
  .refine((s) => /^[\p{L}\p{N}_][\p{L}\p{M}\p{N}_]{1,39}$/u.test(s), 'hashtags are letters, digits or _ (2-40)')
  .transform((s) => `#${s}`);

export const imagePostSchema = z.object({
  kind: z.enum(IMAGE_POST_KINDS),
  // The look (templates/rules.js); posts made before templates are classic.
  template: z.enum(TEMPLATE_IDS).default('classic'),
  // The company the news is about: one logo of the library (src/imageposts/logos.js), drawn by the Newsroom template. Never a free-form picture.
  brand: z.string().refine(isLogoId, 'must be a logo of the library').nullish(),
  language: z.enum(['hinglish', 'en', 'hi']).default('hinglish'),
  title: slideLine(90),
  slides: z.array(slideSchema).min(MIN_SLIDES).max(MAX_SLIDES),
  caption: z.string().trim().min(20).max(CAPTION_MAX)
    .refine((s) => !/[\u0000-\u0009\u000B-\u001F\u007F]/.test(s), 'contains a control character')
    // (the zero-width joiner stays allowed here: emoji in a caption are built with it)
    .refine((s) => !HIDDEN.test(s.replace(/‍/g, '')), 'contains an invisible or broken character (direction override, zero-width space)')
    .refine((s) => !LINK.test(s), 'contains a link (Instagram captions cannot link; name the source instead)'),
  hashtags: z.array(hashtag).max(MAX_HASHTAGS).default([]),
  sources: z.array(sourceSchema).max(10).default([]),
  // The AI's other hooks for the cover (src/imageposts/hooks.js), offered in the editor; and for news, what a real
  // photo search should look for ("Tesla Roadster"). Optional: posts made before 17 Oct have neither.
  hookOptions: z.array(slideLine(80)).max(3).optional(),
  // The hook on the cover: who chose it, the slide that answers it and the revision (src/content/hook-answer.js).
  hookChoice: hookChoiceSchema.nullish(),
  photoQuery: slideLine(60).optional(),
  // Optional and never defaulted, so an old post's JSON and hash stay as they were: absent = a carousel; guide = a
  // six-slide short guide.
  format: z.literal('carousel').optional(),
  guide: z.literal(true).optional(),
});

// A single picture: one slide taken from a post, in the classic look; altText describes it for people who cannot see it.
export const SINGLE_TYPES = new Set(['cover', 'point', 'stat', 'compare', 'list']);
const singlePostSchema = imagePostSchema.extend({
  format: z.literal('single'),
  slides: z.array(slideSchema).length(1, 'A single picture has exactly one slide.'),
  altText: slideLine(420).optional(),
});

function singleIssues(post) {
  const issues = [];
  if (post.template !== 'classic') issues.push('template: A single picture uses the classic look.');
  if (!SINGLE_TYPES.has(post.slides[0].type)) issues.push('slides.0: This kind of slide cannot be a single picture.');
  return issues;
}

const FACT_SLIDES = new Set(['point', 'list', 'stat', 'table', 'timeline', 'quote', 'answer', 'rank']);
const LETTERS = ['A', 'B', 'C', 'D'];

/** The rules of the post's template: kinds, slide types, cover parts, and each template's story. */
function templateIssues(post) {
  const { template, slides, kind } = post;
  const rules = TEMPLATE_RULES[template];
  const issues = [];
  if (!rules.kinds.includes(kind)) issues.push(`template: ${template} is only for ${rules.kinds.join(' or ')} posts`);
  slides.forEach((s, i) => {
    if (!rules.types.includes(s.type)) issues.push(`slides.${i}: ${template} cannot draw a ${s.type} slide`);
  });
  const cover = slides[0];
  if (cover?.type === 'cover') {
    for (const part of ['options', 'context', 'photo', 'person']) {
      if (cover[part] && !rules.cover.includes(part)) issues.push(`slides.0: ${template} covers have no ${part}`);
    }
  }
  const of = (type) => slides.map((s, i) => ({ s, i })).filter((x) => x.s.type === type);
  if (template === 'classic') {
    slides.forEach((s, i) => {
      if (s.type === 'shot' && (s.caption ?? '').length > 120) issues.push(`slides.${i}: a screenshot caption is at most 120 characters`);
    });
  }
  if (template === 'quiz') {
    const options = cover?.options ?? [];
    if (options.length < 2) issues.push('slides.0: a quiz cover needs 2-4 options (the answers people guess)');
    const answers = of('answer');
    if (answers.length !== 1) issues.push('quiz: needs exactly one answer slide');
    for (const { s, i } of answers) {
      if (i !== 1) issues.push(`slides.${i}: the answer must be the second slide, right after the question`);
      const at = LETTERS.indexOf(s.answer);
      if (options.length >= 2 && (at < 0 || at >= options.length)) issues.push(`slides.${i}: answer ${s.answer} is not one of the ${options.length} options`);
    }
  }
  if (template === 'top3') {
    const ranks = of('rank');
    const inOrder = ranks.length === 3 && ranks.every(({ s, i }, j) => s.rank === 3 - j && i === 1 + j);
    if (!inOrder) issues.push('top3: the rank slides must count down 3, 2, 1, right after the cover');
  }
  if (template === 'chat') {
    if (cover?.context?.type !== 'chat') issues.push('slides.0: a chat cover needs the message the reader got (context, type chat)');
    if (of('chat').length < 2) issues.push('chat: needs 2 chat slides (the wrong reply, then the right one)');
    if (!of('prompt').length) issues.push('chat: needs the prompt slide');
  }
  if (template === 'mistake') {
    if (!cover?.context) issues.push('slides.0: a galti vs sahi cover needs the message the reader got (context)');
    const bad = of('example').filter((x) => x.s.tone === 'bad');
    const good = of('example').filter((x) => x.s.tone === 'good');
    if (bad.length !== 1) issues.push('mistake: needs one bad example (tone bad, the galti)');
    if (good.length !== 1) issues.push('mistake: needs one good example (tone good, the sahi reply)');
    if (bad.length === 1 && good.length === 1 && bad[0].i > good[0].i) issues.push('mistake: the bad example (galti) must come before the good one');
    if (!of('prompt').length) issues.push('mistake: needs the prompt slide');
  }
  return issues;
}

/** Check a post: shape, then the rules a schema cannot say (order of slides, every news fact sourced). */
export function validateImagePost(input) {
  const single = input?.format === 'single';
  const parsed = (single ? singlePostSchema : imagePostSchema).safeParse(input);
  if (!parsed.success) {
    return { ok: false, issues: parsed.error.issues.map((i) => `${i.path.join('.') || 'post'}: ${i.message}`) };
  }
  const post = parsed.data;
  const issues = single ? singleIssues(post) : [];
  const { slides } = post;
  if (!single) {
    if (slides[0].type !== 'cover') issues.push('slides.0: the first slide must be the cover');
    if (slides.at(-1).type !== 'cta') issues.push(`slides.${slides.length - 1}: the last slide must be the call to action (cta)`);
    if (slides.filter((s) => s.type === 'cover').length > 1) issues.push('only one cover slide');
    if (slides.filter((s) => s.type === 'cta').length > 1) issues.push('only one call to action (cta) slide');
  }
  const known = new Set(post.sources.map((s) => s.id));
  if (known.size !== post.sources.length) issues.push('sources: two sources share an id');
  if (post.kind === 'news' && !post.sources.length) issues.push('sources: a news post needs at least one source');
  slides.forEach((s, i) => {
    if (s.type === 'table') {
      s.rows.forEach((r, j) => {
        if (r.cells.length !== s.columns.length) issues.push(`slides.${i}.rows.${j}: ${r.cells.length} cells for ${s.columns.length} columns`);
      });
    }
    for (const id of s.sourceIds ?? []) if (!known.has(id)) issues.push(`slides.${i}: cites ${id}, which is not in sources`);
    if (post.kind === 'news' && FACT_SLIDES.has(s.type) && !(s.sourceIds ?? []).length) issues.push(`slides.${i}: a news fact needs a source (sourceIds)`);
  });
  issues.push(...templateIssues(post));
  return issues.length ? { ok: false, issues } : { ok: true, value: post };
}

/**
 * "*Gemini* ab *paid users* ko" → [{w:'Gemini', accent:true}, {w:'ab', accent:false}, {w:'paid', accent:true},
 * {w:'users', accent:true}, {w:'ko', accent:false}]: stars mark the words that stand out (one word or a short run).
 * A star that is never closed marks nothing.
 */
export function accentWords(text) {
  const words = [];
  let openAt = -1;
  for (const word of String(text ?? '').trim().split(/\s+/).filter(Boolean)) {
    const w = word.replace(/\*/g, '');
    if (!w) continue;
    const starts = word.startsWith('*');
    const ends = /\*[?!.,:;)"']*$/.test(word) && (!starts || word.length > 1);
    if (starts && openAt < 0) openAt = words.length;
    words.push({ w, accent: openAt >= 0 });
    if (ends && openAt >= 0) openAt = -1;
  }
  if (openAt >= 0) for (let i = openAt; i < words.length; i += 1) words[i] = { ...words[i], accent: false };
  return words;
}

/** Every line of text a slide shows (stars removed): for previews, search and checks. */
export function slideText(slide) {
  const plain = (s) => (s ? accentWords(s).map((x) => x.w).join(' ') : null);
  const ctx = slide.context ?? {};
  const parts = {
    cover: [slide.badge, plain(slide.hook), slide.sub, ...(slide.options ?? []), ctx.from, ctx.role, ctx.subject, ctx.text, ctx.label, slide.photo?.credit, slide.person?.credit],
    point: [plain(slide.heading), plain(slide.body)],
    list: [plain(slide.heading), ...(slide.items ?? []).map(plain)],
    steps: [plain(slide.heading), ...(slide.steps ?? []).map(plain)],
    prompt: [slide.label, slide.prompt, slide.note],
    stat: [slide.value, plain(slide.label)],
    compare: [plain(slide.heading), slide.beforeLabel, plain(slide.before), slide.afterLabel, plain(slide.after)],
    shot: [plain(slide.heading), plain(slide.caption), slide.credit],
    table: [plain(slide.heading), ...(slide.columns ?? []), ...(slide.rows ?? []).map((r) => `${r.label}: ${r.cells.map(plain).join(' | ')}`), plain(slide.note)],
    cta: [plain(slide.headline), plain(slide.sub)],
    timeline: [plain(slide.heading), ...(slide.events ?? []).map((e) => `${e.when}: ${plain(e.text)}`)],
    quote: [plain(slide.heading), plain(slide.context), plain(slide.quote), slide.truthLabel, plain(slide.truth)],
    lesson: [plain(slide.heading), plain(slide.statement), ...(slide.items ?? []).map(plain)],
    chat: [...(slide.messages ?? []).map((m) => plain(m.text)), slide.stamp?.text, plain(slide.note)],
    answer: [`${slide.answer}: ${slide.word}`, plain(slide.body)],
    example: [slide.label, plain(slide.text), ...(slide.points ?? []).map(plain)],
    rank: [`#${slide.rank} ${slide.kicker}`, slide.name, slide.tag, plain(slide.why)],
  }[slide.type] ?? [];
  return [...parts, slide.teaser].filter(Boolean);
}

/** The text that goes with the pictures: the caption, then the hashtags on their own line. */
export function captionWithTags(post) {
  return post.hashtags?.length ? `${post.caption}\n\n${post.hashtags.join(' ')}` : post.caption;
}
