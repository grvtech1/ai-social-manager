// Deterministic, no-cost drafting. Idea-bank entries become complete scripts; news topics get an
// honest attribution-first draft that QC flags for original value before approval.
import { computeDisclosures, instagramMeta, youtubeMeta } from './platform.js';
import { nowIso, truncate } from '../core/util.js';
import { AI_TERMS } from '../research/scope.js';

function seriesName(settings, seriesId) {
  return settings.series.find((s) => s.id === seriesId)?.name ?? seriesId;
}

function brandSub(settings) {
  return settings.brand.handles.instagram || settings.brand.handles.youtube || settings.brand.name;
}

function finish({ settings, topic, hooks, recommendedHook, hookRationale, scenes, claims, sources, demo, cta, cover, tags, hashtags, timeSensitive, method, experiment }) {
  const disclosures = computeDisclosures({ settings, scenes, demoRequired: demo.required });
  const hookText = hooks[recommendedHook].text;
  return {
    schemaVersion: 1,
    topic,
    language: 'en',
    hooks,
    recommendedHook,
    hookRationale,
    scenes,
    demo,
    cta,
    cover,
    sources,
    claims,
    disclosures,
    platforms: {
      youtube: youtubeMeta({ title: `${topic.title} | ${topic.series}`, question: topic.question, takeaway: topic.takeaway, sources, disclosures, brand: settings.brand, tags: [...tags, 'AI', 'learn AI', topic.series] }),
      instagram: instagramMeta({ hook: hookText, takeaway: topic.takeaway, cta: cta.text, sources, disclosures, hashtags, maxHashtags: settings.publishing.instagram.maxHashtags }),
    },
    timeSensitive,
    experiment,
    generation: { method, provider: 'template', model: null, at: nowIso() },
  };
}

export function packageFromIdea(idea, settings, { experiment = null, method = 'template', preferredHookAngle = null } = {}) {
  const name = seriesName(settings, idea.series);
  const recommended = pickHook(idea.hooks, idea.recommendedHook, experiment, preferredHookAngle);
  const scenes = [
    { id: 'hook', role: 'hook', narration: idea.loop ? `${idea.hooks[recommended].text} ${idea.loop}` : idea.hooks[recommended].text, visual: { type: 'title', kicker: name, headline: idea.cover }, claimIds: [] },
    ...applyDurationVariant(idea.scenes, experiment).map((s, i) => ({ id: `s${i + 1}`, role: s.role, narration: s.narration, visual: s.visual, claimIds: s.claims ?? [] })),
    { id: 'cta', role: 'cta', narration: idea.cta.text, visual: { type: 'cta', headline: truncate(idea.cta.text, 80), sub: truncate(brandSub(settings), 80) }, claimIds: [] },
  ];
  const usedClaims = new Set(scenes.flatMap((s) => s.claimIds));
  return finish({
    settings,
    topic: { title: idea.title, pillar: idea.pillar, series: name, audience: idea.audience, problem: idea.problem, question: idea.question, takeaway: idea.takeaway },
    hooks: idea.hooks,
    recommendedHook: recommended,
    hookRationale: idea.hooks[recommended].rationale,
    scenes,
    claims: idea.claims.filter((c) => usedClaims.has(c.id)),
    sources: idea.sources.map((s) => ({ id: s.id, url: s.url, publisher: s.publisher, title: s.title, publishedAt: null, retrievedAt: s.verified ? `${s.verified}T00:00:00.000Z` : null, evidenceId: null, verifiedAt: s.verified ?? null })),
    demo: { required: idea.demoRequired, instructions: idea.demoInstructions ?? [], ...(idea.demoEssential ? { essential: true } : {}) },
    cta: idea.cta,
    cover: { text: idea.cover },
    tags: idea.tags ?? [],
    hashtags: idea.hashtags ?? [],
    timeSensitive: idea.kind !== 'evergreen',
    method,
    experiment,
  });
}

function pickHook(hooks, recommended, experiment, preferredAngle = null) {
  if (experiment?.variable === 'hook_angle') {
    const idx = hooks.findIndex((h) => h.angle === experiment.variant);
    if (idx >= 0) return idx;
  }
  // The learning loop's preferred angle (only set once results clearly favour it).
  const learned = preferredAngle ? hooks.findIndex((h) => h.angle === preferredAngle) : -1;
  return learned >= 0 ? learned : recommended;
}

function applyDurationVariant(scenes, experiment) {
  if (experiment?.variable !== 'duration' || experiment.variant !== 'short' || scenes.length <= 3) return scenes;
  // Short variant: drop the last pure explanation scene, keep demo and takeaway.
  const idx = scenes.map((s) => s.role).lastIndexOf('explanation');
  return idx >= 0 ? scenes.filter((_, i) => i !== idx) : scenes;
}

const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : 'date not stated');

export function packageFromNews(topic, evidence, settings, { experiment = null } = {}) {
  const orderedEvidence = [...evidence].sort((a, b) => (a.trust_tier === 'primary' ? -1 : 0) - (b.trust_tier === 'primary' ? -1 : 0));
  const [primary] = orderedEvidence;
  const short = truncate(primary.title.replace(/\s*[|—–-]\s*[^|—–-]*$/, ''), 70);
  const sources = orderedEvidence.slice(0, 6).map((e, i) => ({ id: `s${i + 1}`, url: e.url, publisher: e.publisher, title: truncate(e.title, 200), publishedAt: e.published_at, retrievedAt: e.retrieved_at, evidenceId: e.id, verifiedAt: null, linkTrusted: e.linkTrusted !== false }));
  const mainClaim = primary.claims?.[0] ?? { text: primary.title, type: primary.is_vendor ? 'vendor_claim' : 'confirmed_fact' };
  const claims = [{ id: 'c1', text: truncate(mainClaim.text, 300), type: mainClaim.type === 'rumor' ? 'rumor' : mainClaim.type, sourceIds: ['s1'] }];
  const attribution = primary.is_vendor ? `${primary.publisher} says` : `According to ${primary.publisher}`;
  const unknowns = (primary.open_questions ?? []).slice(0, 3);
  // AI news, or a tech story (Settings → Research covers both since 19 Oct): the words on screen say which.
  const ai = AI_TERMS.test(`${topic.title} ${primary.title}`);
  const kind = ai ? 'AI news' : 'Tech news';
  const hooks = [
    { text: truncate(`${primary.publisher} just announced: ${short}. What actually changed?`, 120), angle: 'news', rationale: 'Names the source and promises the substance.' },
    { text: truncate(`New from ${primary.publisher}: ${short}. Here's what we know so far.`, 120), angle: 'news', rationale: 'Sets honest expectations about what is confirmed.' },
    { text: truncate(`Does this ${primary.publisher} update matter for you? Let's check the facts.`, 120), angle: 'question', rationale: 'Frames relevance before detail.' },
  ];
  const scenes = [
    { id: 'hook', role: 'hook', narration: hooks[0].text, visual: { type: 'title', kicker: ai ? 'AI News' : 'Tech News', headline: short }, claimIds: [] },
    { id: 's1', role: 'explanation', narration: truncate(`${attribution}: ${mainClaim.text}`, 400), visual: { type: 'title', kicker: `${truncate(primary.publisher, 24)} · ${fmtDate(primary.published_at)}`, headline: short, sub: primary.is_vendor ? 'Company announcement' : 'News report' }, claimIds: ['c1'] },
    {
      id: 's2', role: 'explanation',
      narration: unknowns.length ? `What isn't clear yet: ${unknowns.join(' ')}` : 'The announcement gives the key details; check the official post for anything specific to your region.',
      visual: { type: 'bullets', heading: 'Not confirmed yet', items: (unknowns.length ? unknowns : ['Region-specific details']).map((q) => truncate(q, 80)).slice(0, 4) },
      claimIds: [],
    },
    { id: 's3', role: 'takeaway', narration: 'Before you change how you work, read the official post and check whether it is available to you.', visual: { type: 'title', kicker: 'Takeaway', headline: 'Check availability before you switch' }, claimIds: [] },
    { id: 'cta', role: 'cta', narration: 'Follow for AI and tech news without the hype.', visual: { type: 'cta', headline: 'AI and tech news without the hype', sub: truncate(brandSub(settings), 80) }, claimIds: [] },
  ];
  return finish({
    settings,
    topic: { title: truncate(short, 120), pillar: 'news', series: seriesName(settings, 'ai-news'), audience: settings.audience.segments.join(', '), problem: `Hard to tell what ${ai ? 'an AI' : 'a tech'} announcement actually changes`, question: `What did ${primary.publisher} announce, and does it matter to me?`, takeaway: 'Read the official post and check availability before changing your workflow.' },
    hooks,
    recommendedHook: 0,
    hookRationale: 'Attribution-first news hook (template draft — personalise before approving).',
    scenes,
    claims,
    sources,
    demo: { required: false, instructions: [] },
    cta: { text: 'Follow for AI and tech news without the hype.', action: 'follow' },
    cover: { text: truncate(short, 60) },
    tags: [primary.publisher, kind],
    hashtags: ai ? ['#AInews', '#AI'] : ['#TechNews', '#Tech'],
    timeSensitive: true,
    method: 'template',
    experiment,
  });
}

/**
 * Monthly recap: the month's three strongest stories, one scene each, every line attributed
 * to its own source. Template draft — personalise the "why it matters" before approving.
 */
export function packageFromRecap(topic, evidence, settings, { experiment = null } = {}) {
  const items = evidence.slice(0, 3);
  const month = topic.title.match(/\(([^)]+)\)$/)?.[1] ?? 'this month';
  const sources = items.map((e, i) => ({ id: `s${i + 1}`, url: e.url, publisher: e.publisher, title: truncate(e.title, 200), publishedAt: e.published_at, retrievedAt: e.retrieved_at, evidenceId: e.id, verifiedAt: null, linkTrusted: e.linkTrusted !== false }));
  const claims = items.map((e, i) => {
    const c = e.claims?.[0] ?? { text: e.title, type: e.is_vendor ? 'vendor_claim' : 'confirmed_fact' };
    return { id: `c${i + 1}`, text: truncate(c.text, 300), type: c.type === 'rumor' ? 'rumor' : c.type, sourceIds: [`s${i + 1}`] };
  });
  const headline = (e) => truncate(e.title.replace(/\s*[|—–-]\s*[^|—–-]*$/, ''), 60);
  const hooks = [
    { text: truncate(`Three AI changes from ${month} that are actually worth knowing.`, 120), angle: 'news', rationale: 'Promises a filtered, useful list.' },
    { text: truncate(`Missed AI news in ${month}? Here are the three that matter.`, 120), angle: 'question', rationale: 'Speaks to people who could not keep up.' },
    { text: 'Skip the AI hype. These three updates are the real ones.', angle: 'contrast', rationale: 'Positions against noise.' },
  ];
  const scenes = [
    { id: 'hook', role: 'hook', narration: hooks[0].text, visual: { type: 'title', kicker: 'AI this month', headline: truncate(`${month}: 3 changes`, 60) }, claimIds: [] },
    ...items.map((e, i) => ({
      id: `s${i + 1}`, role: 'explanation',
      narration: truncate(`${i + 1}. ${e.is_vendor ? `${e.publisher} says` : `According to ${e.publisher}`}: ${claims[i].text}`, 400),
      visual: { type: 'title', kicker: `${i + 1} · ${truncate(e.publisher, 24)} · ${fmtDate(e.published_at)}`, headline: headline(e), sub: e.is_vendor ? 'Company announcement' : 'News report' },
      claimIds: [claims[i].id],
    })),
    { id: 's9', role: 'takeaway', narration: 'Before switching tools, open each official post and check whether it is available in India.', visual: { type: 'title', kicker: 'Takeaway', headline: 'Check availability in India first' }, claimIds: [] },
    { id: 'cta', role: 'cta', narration: 'Follow for one useful AI recap every month.', visual: { type: 'cta', headline: 'One useful recap a month', sub: truncate(brandSub(settings), 80) }, claimIds: [] },
  ];
  const pkg = finish({
    settings,
    topic: { title: truncate(topic.title, 120), pillar: 'news', series: seriesName(settings, 'ai-news'), audience: settings.audience.segments.join(', '), problem: 'Too much AI news to follow', question: `Which AI changes from ${month} matter to me?`, takeaway: 'Three verified changes, each with its source. Check availability before switching.' },
    hooks, recommendedHook: 0, hookRationale: 'Filtered-list recap hook (template draft — add why each matters before approving).',
    scenes, claims, sources,
    demo: { required: false, instructions: [] },
    cta: { text: 'Follow for one useful AI recap every month.', action: 'follow' },
    cover: { text: truncate(`AI in ${month}: 3 changes`, 60) },
    tags: ['AI news', 'monthly recap'], hashtags: ['#AInews', '#AI'],
    timeSensitive: true, method: 'template', experiment,
  });
  return { ...pkg, recap: true };
}

/** Placeholder package for a manual topic with no idea or evidence; QC blocks it until edited. */
export function skeletonPackage(title, settings, seriesId = 'ai-in-30') {
  const name = seriesName(settings, seriesId);
  const hooks = [
    { text: `[EDIT] Question hook about ${truncate(title, 60)}`, angle: 'question', rationale: '[EDIT]' },
    { text: `[EDIT] Outcome hook about ${truncate(title, 60)}`, angle: 'outcome', rationale: '[EDIT]' },
    { text: `[EDIT] Myth hook about ${truncate(title, 60)}`, angle: 'myth', rationale: '[EDIT]' },
  ];
  const scenes = [
    { id: 'hook', role: 'hook', narration: hooks[0].text, visual: { type: 'title', kicker: name, headline: truncate(title, 120) }, claimIds: [] },
    { id: 's1', role: 'context', narration: '[EDIT] The problem in one sentence.', visual: { type: 'title', kicker: 'The problem', headline: '[EDIT]' }, claimIds: [] },
    { id: 's2', role: 'explanation', narration: '[EDIT] The explanation or demonstration.', visual: { type: 'bullets', heading: '[EDIT]', items: ['[EDIT]'] }, claimIds: [] },
    { id: 's3', role: 'takeaway', narration: '[EDIT] The one takeaway.', visual: { type: 'title', kicker: 'Takeaway', headline: '[EDIT]' }, claimIds: [] },
    { id: 'cta', role: 'cta', narration: 'Follow for one useful AI idea every day.', visual: { type: 'cta', headline: 'One useful AI idea every day', sub: truncate(brandSub(settings), 80) }, claimIds: [] },
  ];
  return finish({
    settings,
    topic: { title: truncate(title, 120), pillar: 'tutorial', series: name, audience: settings.audience.segments.join(', '), problem: '[EDIT]', question: '[EDIT]', takeaway: '[EDIT]' },
    hooks, recommendedHook: 0, hookRationale: '[EDIT]', scenes, claims: [], sources: [],
    demo: { required: false, instructions: [] }, cta: { text: 'Follow for one useful AI idea every day.', action: 'follow' }, cover: { text: truncate(title, 60) },
    tags: [], hashtags: ['#AI'], timeSensitive: false, method: 'manual', experiment: null,
  });
}
