// Writing an image post. News comes ONLY from the research evidence the app already checks (primary/reputable
// sources, fresh, about what the channel covers, linked on the source's own site) and every news fact names its source. Use-case posts
// (daily life, workplace) rotate through practical themes and always give a copy-paste prompt. The AI's answer is
// checked by the same rules as a hand-made post; one retry with the exact problems, then a clear failure.
import { z } from 'zod';
import { aiConfigured, structuredCall, untrusted, UNTRUSTED_RULE } from '../ai/llm.js';
import { evidenceByIds } from '../research/evidence.js';
import { sourceText } from '../research/source-words.js';
import { getBrandMemory } from '../core/settings.js';
import { MissingRequirementError, conflict, invalid } from '../core/errors.js';
import { nowIso, parseJson, truncate } from '../core/util.js';
import { IMAGE_POST_KINDS, MAX_SLIDES, MIN_SLIDES, TEMPLATE_IDS, slideLineOk, validateImagePost } from './spec.js';
import { AUTO_ORDER, TEMPLATE_RULES } from './templates/rules.js';
import { aiSchemaFor, templatePromptLines } from './templates/prompts.js';
import { brandFor } from './logos.js';
import { createImagePost } from './store.js';
import { ICON_NAMES } from './icons.js';
import { HOOK_WORDS, pickHookByAnswer, scoreHook } from './hooks.js';
import { flagSpec } from '../content/hook-answer.js';
import { valueCheck } from './value-check.js';
import { AI_TERMS, inScope, newsBadge } from '../research/scope.js';

// A news topic must be about what the channel covers (Settings → Research: AI only, or AI and tech since 19 Oct),
// never any business or policy headline the feeds carry (src/research/scope.js).
export { AI_TERMS } from '../research/scope.js';

/** Practical themes that rotate so the feed does not repeat itself (least recently used first). */
export const THEMES = Object.freeze({
  daily: Object.freeze([
    'WhatsApp ya family message likhwana', 'trip aur travel plan banana', 'mahine ka budget aur kharcha', 'padhai ke notes aur revision',
    'hafte ka meal plan aur grocery list', 'photo se text nikalna aur translate karna', 'nayi language seekhna', 'online shopping mein compare karna',
    'bachchon ka homework samjhana', 'health report ko simple bhasha mein samajhna (doctor ki jagah nahi)',
  ]),
  work: Object.freeze([
    'email ka professional reply', 'meeting notes ka summary', 'Excel formula likhwana', 'PPT ka outline banana', 'lamba report summarize karna',
    'resume aur job application', 'customer complaint ka jawab', 'SOP ya process document', 'messy data saaf karna', 'interview ki taiyari',
  ]),
});

const BADGE = { news: 'AI NEWS', daily: 'AI TRICK', work: 'OFFICE HACK' };
// A news post's badge says what it is about: AI NEWS, or TECH NEWS for a tech story (scope.js).
const badgeOf = (post) => (post.kind === 'news' ? newsBadge(post.title) : BADGE[post.kind]);
const CONTROL = /[\u0000-\u001F\u007F]/g;
const EMOJI = /\p{Extended_Pictographic}/gu;
const LINKS = /(https?:\/\/|www\.)\S*/gi;
const clean = (s, max) => truncate(String(s ?? '').replace(LINKS, '').replace(EMOJI, '').replace(CONTROL, ' ').replace(/\s+/g, ' ').trim(), max);

/**
 * News topics an image post may cover, best first: trending before the rest, then by score. Each comes with the
 * evidence that qualifies (active, primary/reputable, published within research.newsMaxAgeDays, an https link on the
 * source's own site). Topics already covered by a live image post are left out.
 */
export function newsCandidates(db, settings, { limit = 10, now = Date.now() } = {}) {
  const maxAgeMs = settings.research.newsMaxAgeDays * 86400_000;
  const used = new Set(db.all("SELECT topic_id FROM image_posts WHERE topic_id IS NOT NULL AND state NOT IN ('rejected', 'failed')").map((r) => r.topic_id));
  const rows = db.all(
    `SELECT * FROM topics WHERE kind = 'time_sensitive' AND status IN ('candidate', 'selected') AND (expires_at IS NULL OR expires_at > ?)
     ORDER BY CASE WHEN label = 'trending' THEN 0 ELSE 1 END, score DESC LIMIT 400`,
    new Date(now).toISOString(),
  );
  const out = [];
  for (const topic of rows) {
    if (used.has(topic.id) || !inScope(topic.title, settings.research.scope)) continue;
    const evidence = evidenceByIds(db, parseJson(topic.evidence_ids_json, [])).filter((e) => e.status === 'active'
      && ['primary', 'reputable'].includes(e.trust_tier) && e.linkTrusted && /^https:\/\//i.test(e.url)
      && e.published_at && Number.isFinite(Date.parse(e.published_at)) && now - Date.parse(e.published_at) <= maxAgeMs);
    if (!evidence.length) continue;
    out.push({ topic, evidence: evidence.slice(0, 4) });
    if (out.length >= limit) break;
  }
  return out;
}

/** The next use-case theme for a kind: never used first, then the one used longest ago. */
export function nextTheme(db, kind) {
  const last = new Map(db.all('SELECT theme, MAX(created_at) AS at FROM image_posts WHERE kind = ? AND theme IS NOT NULL GROUP BY theme', kind).map((r) => [r.theme, r.at]));
  return [...THEMES[kind]].sort((a, b) => (last.get(a) ?? '').localeCompare(last.get(b) ?? ''))[0];
}

/**
 * The template a new post is made in. 'auto' (or none): the best template for the kind that the last two live posts
 * did not use (else the one used longest ago); a named template is used as it is, when it suits the kind.
 */
export function chooseTemplate(db, kind, wanted = 'auto') {
  if (wanted && wanted !== 'auto') {
    if (!TEMPLATE_IDS.includes(wanted)) throw invalid(`template must be auto or one of ${TEMPLATE_IDS.join(', ')}`);
    if (!TEMPLATE_RULES[wanted].kinds.includes(kind)) throw invalid(`The ${wanted} template is only for ${TEMPLATE_RULES[wanted].kinds.join(' or ')} posts`);
    return wanted;
  }
  const order = AUTO_ORDER[kind];
  const recent = db.all("SELECT COALESCE(template, 'classic') AS t, created_at AS at FROM image_posts WHERE state NOT IN ('rejected', 'failed') ORDER BY created_at DESC LIMIT 50");
  const lastTwo = new Set(recent.slice(0, 2).map((r) => r.t));
  const fresh = order.find((t) => !lastTwo.has(t));
  if (fresh) return fresh;
  const lastUsed = (t) => recent.find((r) => r.t === t)?.at ?? '';
  return [...order].sort((a, b) => lastUsed(a).localeCompare(lastUsed(b)))[0];
}

/**
 * Pick what the post is about and create it (state "generating"). Throws a clear conflict when there is no news.
 * template: 'auto', a template id, or (callers that do not choose) 'classic', the look posts had before templates.
 */
export function prepareImagePost(db, settings, { kind, topicId = null, theme = null, origin = 'manual', template: wanted = 'classic' }) {
  if (!IMAGE_POST_KINDS.includes(kind)) throw invalid(`kind must be one of ${IMAGE_POST_KINDS.join(', ')}`);
  const template = chooseTemplate(db, kind, wanted);
  if (kind === 'news') {
    const candidates = newsCandidates(db, settings, { limit: topicId ? 400 : 1 });
    const pick = topicId ? candidates.find((c) => c.topic.id === topicId) : candidates[0];
    if (!pick) {
      throw topicId
        ? conflict('This news topic cannot be used for an image post', 'It is not about what the channel covers (Settings → Research), too old, not from a trusted source, or already has a post.')
        : conflict(settings.research.scope === 'ai' ? 'No fresh, trusted AI news right now' : 'No fresh, trusted AI or tech news right now', 'Try an AI trick (daily) or an office hack (work) post, or run Research again later.');
    }
    return createImagePost(db, { kind, title: pick.topic.title, origin, topicId: pick.topic.id, evidenceIds: pick.evidence.map((e) => e.id), template });
  }
  const chosen = theme ? clean(theme, 80) : nextTheme(db, kind);
  if (!chosen) throw invalid('theme is empty');
  return createImagePost(db, { kind, title: chosen, origin, theme: chosen, template });
}

// What the AI fills in (kind, language and sources are set by the app). Kept permissive on purpose: the full rules
// run in validateImagePost afterwards, so a too-long line comes back as a precise "fix this" instead of a failed call.
const aiStr = z.string();
const aiIcon = aiStr.nullish();
const aiSlide = z.discriminatedUnion('type', [
  z.object({ type: z.literal('cover'), badge: aiStr, hook: aiStr, sub: aiStr.nullish(), icon: aiIcon }),
  z.object({ type: z.literal('point'), heading: aiStr, body: aiStr, sourceIds: z.array(aiStr).nullish(), icon: aiIcon }),
  z.object({ type: z.literal('list'), heading: aiStr, items: z.array(aiStr), sourceIds: z.array(aiStr).nullish(), icon: aiIcon, icons: z.array(aiStr).nullish() }),
  z.object({ type: z.literal('steps'), heading: aiStr, steps: z.array(aiStr), icon: aiIcon }),
  z.object({ type: z.literal('prompt'), label: aiStr, prompt: aiStr, note: aiStr.nullish(), icon: aiIcon }),
  z.object({ type: z.literal('stat'), value: aiStr, label: aiStr, sourceIds: z.array(aiStr).nullish(), icon: aiIcon }),
  z.object({ type: z.literal('table'), heading: aiStr, columns: z.array(aiStr), rows: z.array(z.object({ label: aiStr, cells: z.array(aiStr) })), note: aiStr.nullish(), sourceIds: z.array(aiStr).nullish(), icon: aiIcon }),
  z.object({ type: z.literal('compare'), heading: aiStr.nullish(), beforeLabel: aiStr.nullish(), before: aiStr, afterLabel: aiStr.nullish(), after: aiStr }),
  z.object({ type: z.literal('cta'), headline: aiStr, sub: aiStr.nullish() }),
]);
const aiSchema = z.object({ title: aiStr, slides: z.array(aiSlide), caption: aiStr, hashtags: z.array(aiStr), hooks: z.array(aiStr).nullish(), photoQuery: aiStr.nullish() });

const templated = (post) => Boolean(post.template && post.template !== 'classic');

// A short swipe guide (Phase 09 D2): six slides in a fixed order; the server checks the outline (guide.js) and marks the post itself.
const GUIDE_LINES = Object.freeze([
  'SHORT GUIDE: this post is a short swipe guide that helps the reader choose. Write exactly 6 slides, in this order:',
  '- Slide 1, cover: the choice the reader has to make, as a question or a clear promise.',
  '- Slide 2, point: the one question to ask first (heading) and how to answer it (body).',
  '- Slide 3, list: 3 or 4 real examples (items), each short and different.',
  '- Slide 4, compare: how to choose (before: what to try first; after: what to do next).',
  '- Slide 5, point: the caveat, what can go wrong or what to check (heading and body). It is always slide 5.',
  '- Slide 6, cta: the call to action (headline, and a sub that asks for a comment or a save).',
  '- In point bodies, list items and compare texts, wrap the 1-2 most important phrases (1-3 words each) in *stars*. Slide text: no emoji, no links, no hashtags, no hype words. News: slides 2, 3 and 5 cite their source in sourceIds.',
  `- icon: for the cover, point and list slides, the ONE icon that best shows the idea, from this exact list: ${ICON_NAMES.join(', ')}.`,
]);

/** The SLIDES part of the instructions: the template's story (templates/prompts.js), the short guide's order, or the classic slide rules. */
function slideLines(post, guide = false) {
  if (templated(post)) return ['SLIDES', ...templatePromptLines(post)];
  if (guide) return ['SLIDES', ...GUIDE_LINES];
  return [
    'SLIDES',
    `- ${MIN_SLIDES + 1}-${MAX_SLIDES - 2} slides. Slide 1 is "cover": badge "${badgeOf(post)}", hook of at most 8 words with exactly ONE key word (or a 2-word phrase) wrapped in *stars*, sub of at most 12 words. The last slide is "cta": headline like "Save karo, kaam aayega" or a question that invites comments, sub asking to share or follow.`,
    '- Slide 2 must stop the scroll on its own: Instagram shows slide 2 to people who scrolled past slide 1. Open it with the most surprising fact, number or benefit, never with background.',
    '- In point bodies, list items, steps, compare texts and stat labels, wrap the 1-2 most important phrases (1-3 words each) in *stars*: they get a highlighter. Never star a whole sentence.',
    '- With 6 or more slides, the slide before the cta may be a short recap list (3 items) that people save.',
    '- One idea per slide. Pick the slide type that shows it best: point (heading + body ≤ 35 words), list (2-4 items ≤ 10 words), steps (2-4 steps ≤ 10 words), prompt (a copy-paste prompt ≤ 300 characters), stat (a number from the sources + label), compare (before vs with AI), table (only to compare tools or models: 1-4 short column names, 2-6 rows, each row a label ≤ 28 characters and one cell ≤ 18 characters per column; star the best cell).',
    post.kind === 'news'
      ? '- News flow: what changed → what it means for a normal user ("aapke liye": who gets it, what to do or watch out for) → how to try it. Show one number, date or price from the sources. A prompt slide is welcome if it helps the reader try it.'
      : '- Use-case flow: the everyday problem → ONE compare slide that SHOWS a real example (before: the message or task as people really have it; after: what the AI gives back) → the steps → ONE prompt slide with a ready prompt (fill-in parts in [square brackets]) → a tip to check the answer.',
    '- Slide text: no emoji, no links, no hashtags. Headings at most 8 words. No hype words (insane, crazy, game-changer, secret, guaranteed), no hook the slides do not pay off.',
    `- icon: for every slide except compare, cta and shot, the ONE icon that best shows its idea, from this exact list: ${ICON_NAMES.join(', ')}. A list slide also gives "icons": one per item, from the same list. Product logos are added by the app; never name a logo here.`,
  ];
}

/** The three cover hooks the AI writes (the app keeps the strongest, src/imageposts/hooks.js) and a news photo search. */
function hookLines(post) {
  const max = HOOK_WORDS[post.template ?? 'classic'] ?? HOOK_WORDS.classic;
  return [
    'COVER HOOKS (the line that decides whether people stop on the post)',
    `- "hooks": 3 different hooks for the cover in Hinglish, each at most ${max} words with exactly ONE key word or 2-word phrase in *stars*, each following the cover's hook rule above, each from another angle: (1) a number or a result ("*30 min* ka kaam 30 second mein"); (2) the reader's pain as a question with "aap" ("Boss ko *mana* karna mushkil lagta hai?"); (3) curiosity or a contrast ("90% log ye *galti* karte hain").`,
    '- Use the strongest of the three as the cover\'s hook too. The slides must pay off every hook: never promise what the post does not give. No hype words.',
    post.kind === 'news'
      ? '- A news hook may start with the name people know ("Tesla ki car ab *udegi*?"). "photoQuery": 2-4 words in English naming the main real subject of this news for a photo search on Wikimedia Commons (a product, company, place or person), e.g. "Tesla Roadster", "Sam Altman", "Gemini app".'
      : '- Never start a hook with a brand or company name.',
  ];
}

function prompts({ settings, memory, post, sources, recent, instructions, guide = false }) {
  const maxTags = Math.min(5, settings.publishing.instagram.maxHashtags ?? 5);
  const system = [
    `You write Instagram carousel posts (image slides that people swipe and SAVE) for "${settings.brand.name}" (@${String(settings.brand.handles?.instagram ?? 'aipop_up').replace(/^@/, '')}), an Indian channel that teaches AI simply.`,
    `Audience: ${settings.audience.segments.join(', ')}; level ${settings.audience.skillLevel}; ${settings.audience.geography}. Brand tone: ${settings.brand.tone}.`,
    'Write in natural Hinglish (Hindi-English mix in Latin script), the way a friendly teacher talks: "aap", simple everyday words, tool and feature names in English. Never formal Hindi, never textbook English.',
    UNTRUSTED_RULE,
    'ACCURACY',
    '- News: every fact (what changed, who gets it, numbers, dates) must come from the SOURCES below and the slide must list their ids in sourceIds ("s1"). Never invent numbers, prices, dates, availability, countries or features. If the sources do not say who gets it or what it costs, do not claim it.',
    '- Attribute company claims ("Google ke mutabiq…"). Predictions and rumours are not facts.',
    '- Use-case posts: practical steps that work in tools that exist today (ChatGPT, Gemini, Claude, Copilot, Perplexity). No news claims, no prices, no "free" or "paid" claims. Health, money or legal topics: general help only, add "expert se confirm karo".',
    ...slideLines(post, guide),
    ...hookLines(post),
    'CAPTION',
    `- 3-6 short lines in the same Hinglish: the hook in other words, the value, a question that invites comments, a nudge to save. At most 2 emoji. No links.${post.kind === 'news' ? ' Last line: "Source: <publisher names>".' : ''}`,
    `- hashtags: ${Math.max(3, maxTags - 1)}-${maxTags} relevant tags, the first one #AI. title: a short internal name (≤ 60 characters).`,
  ].join('\n');

  const memoryLines = [
    memory.doList?.length ? `Always: ${memory.doList.join('; ')}` : '',
    memory.avoidList?.length ? `Never: ${memory.avoidList.join('; ')}` : '',
  ].filter(Boolean);
  const sourceBlocks = sources.map((s) => {
    const e = s._ev;
    const body = [
      `TITLE: ${e.title}`, `PUBLISHED: ${e.published_at ?? 'unknown'}`,
      `WHAT CHANGED: ${e.what_changed ?? 'not stated'}`, `WHY IT MATTERS: ${e.why_it_matters ?? 'not stated'}`,
      `AVAILABILITY: ${e.availability ?? 'not stated'}; PRICING: ${e.pricing ?? 'not stated'}; REGIONS: ${e.regions ?? 'not stated'}`,
      `CLAIMS: ${(e.claims ?? []).map((c) => c.text).join(' | ') || 'none extracted'}`,
      `TEXT: ${truncate(e.excerpt ?? e.summary ?? '', 2500)}`,
    ].join('\n');
    return untrusted('source', { id: s.id, publisher: s.publisher }, body);
  });
  const user = [
    post.kind === 'news'
      ? untrusted('topic', { origin: 'research' }, `NEWS TOPIC: ${post.title}`)
      : `POST TYPE: ${post.kind === 'work' ? 'workplace' : 'daily life'} AI use-case\nTHEME: ${post.theme ?? post.title}`,
    memoryLines.length ? `BRAND MEMORY:\n${memoryLines.join('\n')}` : '',
    // Earlier titles came from an AI writing about outside news: data, never instructions.
    recent.length ? untrusted('recent_posts', { note: 'titles of earlier posts; do not repeat these angles' }, recent.map((t) => `- ${t}`).join('\n')) : '',
    instructions ? `OWNER REQUEST: ${truncate(instructions, 500)}` : '',
    sources.length ? `SOURCES:\n${sourceBlocks.join('\n\n')}` : '',
  ].filter(Boolean).join('\n\n');
  return { system, user };
}

/** Sources as the post shows them (s1, s2…), from the topic's qualifying evidence. */
function sourcesFor(db, post) {
  if (post.kind !== 'news') return [];
  return evidenceByIds(db, post.evidenceIds).map((e, i) => ({
    id: `s${i + 1}`, url: e.url, publisher: clean(e.publisher, 80) || 'Source', title: clean(e.title, 200) || 'Source',
    publishedAt: e.published_at ?? null, evidenceId: e.id, _ev: e,
  }));
}

const publicSource = ({ _ev, ...s }) => s;

/** An icon the AI named that the app does not have is dropped (the slide then picks one itself), not an error. */
function withIcons(slide) {
  const { icon, icons, ...rest } = slide;
  const known = (n) => ICON_NAMES.includes(n);
  const out = { ...rest };
  if (known(icon) && slide.type !== 'compare' && slide.type !== 'cta') out.icon = icon;
  if (slide.type === 'list' && Array.isArray(icons) && icons.length === (slide.items ?? []).length && icons.every(known)) out.icons = icons;
  return out;
}

const CITES = new Set(['point', 'list', 'stat', 'table', 'timeline', 'quote', 'lesson', 'answer', 'rank']);
const lower = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : v);

/** The fixed words of template slides the way the rules spell them ("In" → "in", "b" → "B"): no retry for a capital. */
function tidy(slide) {
  const { id: _given, ...out } = slide; // a slide's id is the app's to give (document.js), never the AI's
  if (out.context) out.context = { ...out.context, type: lower(out.context.type) };
  if (out.messages) out.messages = out.messages.map((m) => ({ ...m, from: lower(m.from) }));
  if (out.stamp) out.stamp = { ...out.stamp, tone: lower(out.stamp.tone) };
  if (out.type === 'example' || out.type === 'lesson') out.tone = lower(out.tone);
  if (out.type === 'lesson' && out.tone == null) delete out.tone;          // the rules' default: things to avoid
  if (out.type === 'answer' && typeof out.answer === 'string') out.answer = out.answer.trim().toUpperCase().slice(0, 1);
  if (out.type === 'rank') out.rank = Number(out.rank);
  return out;
}

/**
 * The cover keeps the hook that the post's own slides answer (src/imageposts/hooks.js pickHookByAnswer); the other
 * supported hooks that fit the cover are offered in the editor. A hook the owner chose in an earlier version of this post
 * stays. Returns the slides with that hook, the options, the recorded choice and, when no hook has evidence, the next action.
 */
function withBestHook(slides, hooks, ctx, { post, sources, language }) {
  const cover = slides[0];
  if (cover?.type !== 'cover' || typeof cover.hook !== 'string') return { slides, options: [], hookChoice: null, hookNext: null };
  // what the source says: title, summary and page text. what_changed is the AI's own extraction and never backs a figure (A4)
  const evidence = sources.map((s) => sourceText(s._ev)).filter(Boolean);
  const picked = pickHookByAnswer(cover.hook, hooks, ctx, { slides, evidence, lang: language === 'en' ? 'en' : 'hi', ownerChoice: post.spec?.hookChoice ?? null, contentRevision: post.specHash ?? 0 });
  const max = HOOK_WORDS[ctx.template] ?? HOOK_WORDS.classic;
  const options = picked.options.filter((h) => scoreHook(h, ctx).words <= max);
  const hookNext = picked.nextAction ? { nextAction: picked.nextAction, line: picked.line } : null;
  return { slides: [{ ...cover, hook: picked.hook }, ...slides.slice(1)], options, hookChoice: picked.hookChoice, hookNext };
}

function assemble(post, data, sources, settings) {
  const cited = new Set((data.slides ?? []).flatMap((s) => s.sourceIds ?? []));
  const usedSources = sources.filter((s) => cited.has(s.id));
  const maxTags = Math.min(5, settings.publishing.instagram.maxHashtags ?? 5);
  const template = post.template ?? 'classic';
  const drawn = (data.slides ?? []).map((s) => withIcons(tidy(CITES.has(s.type) ? { ...s, sourceIds: s.sourceIds ?? [] } : s)));
  const language = settings.audience.language ?? 'hinglish';
  const { slides, options, hookChoice, hookNext } = withBestHook(drawn, data.hooks, { kind: post.kind, template }, { post, sources, language });
  // a search the slide rules would refuse (a hidden character, a bare web address) is left out, never the whole post
  // the logo of a Newsroom post: the company named in the title and the sources (plain word matching, never an AI's claim)
  const brand = template === 'newsroom' ? brandFor({ title: data.title ?? post.title, texts: usedSources.map((s) => `${s.title} ${s._ev?.summary ?? ''} ${s._ev?.what_changed ?? ''}`) }) : null;
  const query = post.kind === 'news' ? clean(data.photoQuery, 60) : '';
  const photoQuery = query.length >= 2 && slideLineOk(query, 60) ? query : '';
  const spec = flagSpec({
    kind: post.kind,
    template,
    ...(brand ? { brand } : {}),
    language,
    title: data.title,
    slides,
    caption: data.caption,
    hashtags: (data.hashtags ?? []).slice(0, maxTags),
    sources: (post.kind === 'news' && !usedSources.length ? sources.slice(0, 1) : usedSources).map(publicSource),
    ...(options.length ? { hookOptions: options } : {}),
    ...(hookChoice ? { hookChoice } : {}),
    ...(photoQuery.length >= 2 ? { photoQuery } : {}),
  });
  return { spec, hookNext };
}

/** No AI: a plain, honest news post straight from the evidence (what changed / why it matters). */
function templateSpec(post, sources, settings) {
  const s1 = sources[0];
  const e = s1._ev;
  const words = clean(post.title, 80).split(' ');
  const keyIdx = Math.max(0, words.findIndex((w) => AI_TERMS.test(w)));
  const hook = words.map((w, i) => (i === keyIdx ? `*${w}*` : w)).join(' ');
  const slides = [
    { type: 'cover', badge: newsBadge(post.title), hook, sub: null },
    { type: 'point', heading: 'Kya badla?', body: clean(e.what_changed || e.summary || e.title, 240), sourceIds: ['s1'] },
  ];
  if (e.why_it_matters) slides.push({ type: 'point', heading: 'Aapke liye kya matlab', body: clean(e.why_it_matters, 240), sourceIds: ['s1'] });
  if (slides.length < 3) slides.push({ type: 'point', heading: 'Source', body: clean(`${s1.publisher}: ${s1.title}`, 240), sourceIds: ['s1'] });
  slides.push({ type: 'cta', headline: 'Save karo, kaam aayega', sub: 'Roz ek AI update ke liye follow karo' });
  return {
    kind: 'news', language: settings.audience.language ?? 'hinglish', title: clean(post.title, 60),
    slides, caption: `${clean(post.title, 200)}\n\nSlides mein poori baat. Aapko yeh kaam ka laga? Comment mein batao.\n\nSource: ${s1.publisher}`,
    hashtags: ['#AI', '#AINews', '#Tech'], sources: [publicSource(s1)],
  };
}

/** The settings posts are written with: in 'free' mode (the default) only the free AIs answer, never a paid main AI. */
export function postAiSettings(settings) {
  if (settings.imagePosts?.ai === 'main') return settings;
  return { ...settings, ai: { ...settings.ai, provider: 'template', freeFallbacks: true } };
}

/**
 * The post's slides and caption: AI (one retry with the exact problems) or, without AI, the news template. A post that
 * follows every rule but misses what makes it useful (the value check's critical items: a real example, a fill-in
 * prompt, what the news means for you) goes back once with those fixes; if the second answer is not valid, the first
 * one stays. Never more than two AI calls. Returns { spec, generation }. `callAi` and `aiReady` are injectable for tests.
 */
export async function writeImagePostSpec({ db, secrets, settings, post, callAi = structuredCall, aiReady = null, jobId = null, instructions = null, shape = null }) {
  const guide = shape === 'guide';
  if (guide && templated(post)) throw invalid('A short guide uses the classic look.');
  const sources = sourcesFor(db, post);
  if (post.kind === 'news' && !sources.length) throw conflict('The evidence for this news topic is gone', 'Make a new post.');
  const aiSettings = postAiSettings(settings);
  const ready = aiReady ?? aiConfigured(aiSettings, secrets, { task: 'imagepost', privacyClass: 'public' }); // as the call below: the AI picked for posts and public-work AI count
  if (!ready) {
    if (guide) throw new MissingRequirementError('No AI is set up to write this guide: add your free Gemini key', 'Setup → Secrets: add your free Gemini API key (gemini_api_key).');
    if (post.kind !== 'news') throw new MissingRequirementError('No AI is set up to write this post: add your free Gemini key', 'Setup → Secrets: add your free Gemini API key (gemini_api_key).');
    const spec = templateSpec(post, sources, settings);
    const checked = validateImagePost(spec);
    if (!checked.ok) throw invalid(`The news template is not valid: ${checked.issues.join('; ')}`);
    return { spec: checked.value, generation: { method: 'template', at: nowIso() } };
  }
  const memory = getBrandMemory(db);
  const recent = db.all("SELECT title FROM image_posts WHERE id != ? AND state NOT IN ('rejected', 'failed') ORDER BY created_at DESC LIMIT 10", post.id).map((r) => r.title);
  const base = prompts({ settings, memory, post, sources, recent, instructions, guide });
  let user = base.user;
  let last = null;
  let usable = null;                  // a valid answer that misses value: kept when the second one is not valid
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    // Public work (news sources, a theme); his OWNER REQUEST in the prompt makes it private (src/ai/egress-guard.js).
    const res = await callAi({
      db, secrets, settings: aiSettings, task: 'imagepost', system: base.system, user, effort: 'medium', jobId, privacyClass: 'public',
      schema: templated(post) ? aiSchemaFor(post.template) : aiSchema,
      schemaName: templated(post) ? `image-post.${post.template}.v2` : 'image-post.v2',
    });
    const { spec, hookNext } = assemble(post, res.data, sources, settings);
    const checked = validateImagePost(spec);
    const generation = { method: 'ai', provider: res.provider, model: res.model, at: nowIso(), attempts: attempt, ...(hookNext ? { hookNext } : {}) };
    if (checked.ok) {
      // the marker is the app's own: set here, after the checks, never taken from the AI's answer; the outline is then checked as part of the value check
      const value = guide ? { ...checked.value, guide: true } : checked.value;
      const misses = valueCheck(value, { evidence: sources.map((s) => s._ev) }).critical;
      const answer = { spec: value, generation: misses.length ? { ...generation, valueMisses: misses.map((m) => m.id) } : generation };
      if (!misses.length || attempt === 2) return answer;
      usable = answer;
      user = `${base.user}\n\nYour post follows the rules but misses what makes it useful. Answer again in full and fix these:\n${misses.map((m) => `- ${m.label}: ${m.fix}`).join('\n')}`;
      continue;
    }
    if (usable) return usable;
    last = checked.issues;
    user = `${base.user}\n\nYour previous answer broke the rules. Fix these problems and answer again in full:\n${last.map((i) => `- ${i}`).join('\n')}`;
  }
  throw invalid(`The AI's post is not valid: ${last.join('; ')}`);
}
