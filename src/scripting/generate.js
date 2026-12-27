// Script stage: choose AI or template drafting, apply the planned experiment, store a version.
import { z } from 'zod';
import { aiConfigured, structuredCall, untrusted, UNTRUSTED_RULE } from '../ai/llm.js';
import { PRIVACY } from '../ai/egress-guard.js';
import { visualSchema, BEAT_KINDS, CLAIM_TYPES, cueWords } from '../content/package-schema.js';
import { measuredPace } from '../content/pace.js';
import { addVersion, currentVersion, getItem, getVersion } from '../content/store.js';
import { keepOwnerHook } from '../content/hook-choice.js';
import { applyPresenter, presenterMode, withDisclosures } from '../content/presenter.js';
import { getIdea } from '../research/ideas.js';
import { bySourceValue, deepenEvidence, evidenceByIds, titleIsOwners } from '../research/evidence.js';
import { packageFromIdea, packageFromNews, packageFromRecap, skeletonPackage } from './template.js';
import { computeDisclosures, instagramMeta, youtubeMeta } from './platform.js';
import { getBrandMemory } from '../core/settings.js';
import { MissingRequirementError } from '../core/errors.js';
import { nowIso, parseJson, truncate } from '../core/util.js';
import { getLearningState } from '../analytics/learning-loop.js';
import { HUMAN_STYLE_RULES } from './human-style.js';
import { checkScriptQuality } from '../qc/script-quality.js';
import { HOOK_TEMPLATE_IDS, hookTemplateHint, pickPassingHook } from './hooks.js';
import { assignExperiment } from '../learning/experiments-live.js';
import { scriptPromptLines } from '../learning/rules.js';
import { buildFactPack, linkKey, usableFacts } from '../research/fact-pack.js';
import { factPackPrompt, withFactPack } from './fact-script.js';
import { scriptRules } from '../qc/script-rules.js';
import { recordHookPick } from '../ai-picks/record-hook.js';

const LANGUAGE_LABEL = { en: 'clear, simple English', hi: 'simple Hindi in Devanagari script', hinglish: 'natural Hinglish (Hindi-English mix written in Latin script)' };

// Exported for testing. The structure rule is conditional on hook style so it can be
// verified without running the full AI pipeline.
export const CRAFT_STRUCTURE_RULE =
  'Structure: hook → first useful result, action or sourced example → explanation → takeaway → CTA.' +
  ' Scene 2 starts with proof, the first instruction or the next consequence of the opener.' +
  ' Move background to scene 3 or later unless the first scene already delivers a complete example.';

// Exported for testing: the hook scene's on-screen line is read in one glance (hook.title_words wants 3–5 words).
export const ON_SCREEN_RULE =
  '- On-screen text must be readable on a phone: the hook scene headline and the cover text 3–5 words; other headlines up to 8 words, bullet items up to 6 words, 2–4 bullets.';

// Exported for testing: the voice reads narration as written, so marks and notes would be spoken (script A/B round 2, 12 Dec).
export const SPOKEN_ONLY_RULE =
  '- Narration holds only the words the creator will say out loud: no stage directions, no notes like "// surprising", no *word* emphasis marks, no brackets.';

const aiVisual = visualSchema.options.filter((o) => o.shape.type.value !== 'media');
export const SCRIPT_SCHEMA_NAME = 'script.v1';
export const aiScriptSchema = z.object({
  question: z.string().min(5).max(200),
  problem: z.string().min(5).max(200),
  takeaway: z.string().min(5).max(200),
  hooks: z.array(z.object({ text: z.string().min(5).max(120), angle: z.enum(['question', 'outcome', 'myth', 'contrast', 'news', 'mistake']), rationale: z.string().min(5).max(200), template: z.enum(HOOK_TEMPLATE_IDS).optional() })).length(3),
  recommendedHook: z.number().int().min(0).max(2),
  hookRationale: z.string().min(5).max(300),
  scenes: z
    .array(
      z.object({
        id: z.string().regex(/^[a-z0-9-]{1,12}$/),
        role: z.enum(['hook', 'context', 'demo', 'explanation', 'takeaway', 'cta']),
        narration: z.string().min(1).max(400),
        visual: z.discriminatedUnion('type', aiVisual),
        claimIds: z.array(z.string().max(12)).max(5),
        delivery: z.object({ cue: z.string().max(700), energy: z.enum(['intense', 'high', 'normal', 'calm']), pace: z.enum(['fast', 'normal', 'slow']), tone: z.string().max(40) }).optional(),
        beats: z.array(z.object({ word: z.string().min(1).max(40), text: z.string().min(1).max(28), kind: z.enum(BEAT_KINDS), label: z.string().max(36).optional() })).max(3).optional(),
        layout: z.enum(['face', 'split']).optional(),
      })
    )
    .min(4)
    .max(9),
  claims: z.array(z.object({ id: z.string().regex(/^c\d{1,2}$/), text: z.string().min(5).max(300), type: z.enum(CLAIM_TYPES), sourceIds: z.array(z.string()).max(4) })).max(10),
  demo: z.object({ required: z.boolean(), instructions: z.array(z.string().min(3).max(200)).max(8) }),
  cta: z.object({ text: z.string().min(3).max(120), action: z.enum(['follow', 'subscribe', 'comment', 'save', 'share']) }),
  cover: z.object({ text: z.string().min(2).max(60) }),
  youtube: z.object({ title: z.string().min(5).max(100), description: z.string().min(10).max(1500), tags: z.array(z.string().max(60)).max(12) }),
  instagram: z.object({ caption: z.string().min(10).max(1200), hashtags: z.array(z.string().max(60)).max(10) }),
  disclosureNotes: z.array(z.string().max(200)).max(3),
});

function buildSources({ idea, evidence }) {
  if (evidence.length) {
    return evidence.slice(0, 8).map((e, i) => ({ id: `s${i + 1}`, url: e.url, publisher: e.publisher, title: truncate(e.title, 200), publishedAt: e.published_at, retrievedAt: e.retrieved_at, evidenceId: e.id, verifiedAt: null, linkTrusted: e.linkTrusted !== false, _ev: e }));
  }
  return (idea?.sources ?? []).map((s) => ({ id: s.id, url: s.url, publisher: s.publisher, title: s.title, publishedAt: null, retrievedAt: s.verified ? `${s.verified}T00:00:00.000Z` : null, evidenceId: null, verifiedAt: s.verified ?? null }));
}

function aiPrompts({ settings, memory, series, topic, idea, sources, experiment, experimentInstruction = null, learnedRules = [], instructions, preferredHookAngle = null, language = settings.audience.language, wordsPerSecond = null, factPack = null }) {
  const p = settings.production;
  const target = Math.min(series?.durationSeconds ?? p.durationTargetSeconds, p.durationMaxSeconds);
  // Sized at the pace you really speak (measured from your videos), else the Setup pace.
  const effectivePace = Number.isFinite(wordsPerSecond) && wordsPerSecond > 0 ? wordsPerSecond : p.wordsPerSecond;
  const words = Math.round(target * effectivePace);
  const system = [
    `You are the head writer for "${settings.brand.name}", an educational short-video channel (YouTube Shorts and Instagram Reels).`,
    `Brand promise: ${settings.brand.promise} Tone: ${settings.brand.tone}.`,
    `Audience: ${settings.audience.segments.join(', ')}; level: ${settings.audience.skillLevel}; ${settings.audience.geography}. Write narration in ${LANGUAGE_LABEL[language] ?? LANGUAGE_LABEL.en}.${language === 'hinglish' ? ' Keep on-screen text short and in simple English or Hinglish; keep tool names in English.' : ''}`,
    UNTRUSTED_RULE,
    HUMAN_STYLE_RULES,
    'ACCURACY RULES',
    '- Every factual statement in narration must map to a claim whose sourceIds reference the numbered sources provided. Never invent sources, numbers, quotes, dates, prices, availability or features.',
    '- Attribute company claims in narration ("OpenAI says…", "according to Google…"). Mark predictions as predictions. Leave rumours out unless the topic is the rumour itself, and then call it unconfirmed.',
    '- Never claim personal experience, tests you ran or results you saw. Demonstrations are steps the creator will record; do not describe what the result looked like.',
    '- When the evidence does not state availability, price or regions, say it is not stated. Claim type "advice" is for recommendations and needs no source.',
    ...(factPack ? [factPack.rules] : []),
    'CRAFT RULES',
    `- One audience question, one clear takeaway, exactly one call to action. ${CRAFT_STRUCTURE_RULE}`,
    `- Scene 1 has role "hook" and starts with the recommended hook text. The hook text field contains only the first spoken sentence, at most 8 words. Aim to deliver the first useful detail within ${Math.floor(effectivePace * 5)} spoken words across the opening (about 5 seconds). The last scene has role "cta". Total narration ≈ ${words} words (${target}s at ${effectivePace} words/second).`,
    '- Explain jargon in a short phrase. No filler intros. No hype words (insane, crazy, game-changer, secret, guaranteed), no fake urgency, no hook the video does not pay off.',
    '- Treat the duration target as a planning budget. End as soon as the example and takeaway are clear. Skip extra background, repeated claims and setup for a second topic.',
    ON_SCREEN_RULE,
    SPOKEN_ONLY_RULE,
    '- Terminal commands, error messages or code go in a "code" visual (one line each, up to 8; command lines start with "$ ", comments with "# "), never in bullets or a headline.',
    '- Three hooks, each from a different template below (its id in "template"); recommend one and say why.',
    hookTemplateHint(),
    'PACKAGING',
    `- YouTube title ≤ 70 characters, descriptive and searchable. Description ≤ 900 characters. 5–10 tags. Instagram caption ≤ 600 characters, conversational, at most ${settings.publishing.instagram.maxHashtags} relevant hashtags.`,
    '- No URLs in title, description or caption; the app appends the verified source list itself.',
  ].join('\n');

  const memoryLines = [
    memory.doList.length ? `Always: ${memory.doList.join('; ')}` : '',
    memory.avoidList.length ? `Never: ${memory.avoidList.join('; ')}` : '',
    memory.notes ? `Brand notes: ${truncate(memory.notes, 1500)}` : '',
  ].filter(Boolean);

  const sourceBlocks = sources.map((s) => {
    const e = s._ev;
    const body = e
      ? [`TITLE: ${e.title}`, `PUBLISHED: ${e.published_at ?? 'unknown'}`, `EXTRACTED CLAIMS: ${(e.claims ?? []).map((c) => `[${c.type}] ${c.text}`).join(' | ')}`, `AVAILABILITY: ${e.availability ?? 'not stated'}; PRICING: ${e.pricing ?? 'not stated'}; REGIONS: ${e.regions ?? 'not stated'}`, `OPEN QUESTIONS: ${(e.open_questions ?? []).join(' | ')}`, `TEXT: ${truncate(e.excerpt ?? e.summary ?? '', 3500)}`].join('\n')
      : `TITLE: ${s.title}${s.verifiedAt ? '' : ' (not yet confirmed by a person — use only claims listed in the outline)'}`;
    return untrusted('source', { id: s.id, publisher: s.publisher, url: s.url }, body);
  });

  // Titles from feeds, pages or public comments are untrusted; only the owner's own topics are plain text (a topic
  // "URL add karo" made is named after the page it read).
  const trustedTopic = titleIsOwners(topic);
  const topicLines = `TOPIC: ${topic.title}${topic.problem ? `\nAUDIENCE PROBLEM: ${topic.problem}` : ''}`;
  const user = [
    `SERIES: ${series?.name ?? topic.series} (${series?.format ?? 'explainer'}, ~${target}s)`,
    trustedTopic ? topicLines : untrusted('topic', { origin: topic.origin ?? 'unknown' }, topicLines),
    // Accepted, not fixed (4 Nov): an idea drafted by an AI from audience questions (idea-refill.js, a private call) is AI-written text; when the owner approves it,
    // it counts as the channel's own outline and goes into public script prompts. A paraphrase of a viewer's question can travel with it. PENDING: revisit if it matters.
    idea ? `EDITORIAL OUTLINE (written by the channel; reuse its sourced claims, improve the craft):\n${JSON.stringify({ question: idea.question, takeaway: idea.takeaway, hooks: idea.hooks, scenes: idea.scenes, claims: idea.claims }, null, 1)}` : '',
    experiment ? `EXPERIMENT for this video: vary "${experiment.variable}" → "${experiment.variant}".${experimentInstruction ? ` ${experimentInstruction}` : ''} Keep everything else typical.` : '',
    // Rules he confirmed from his own results (src/learning/rules.js): the registry's sentences, never his words.
    learnedRules.length ? `RULES THE CHANNEL CONFIRMED FROM ITS OWN RESULTS:\n${learnedRules.map((r) => `- ${r}`).join('\n')}` : '',
    preferredHookAngle && experiment?.variable !== 'hook_angle' ? `CHANNEL RESULTS so far favour "${preferredHookAngle}" hooks: recommend that angle unless it clearly does not fit this topic.` : '',
    memoryLines.length ? `BRAND MEMORY:\n${memoryLines.join('\n')}` : '',
    instructions ? `EDITOR REQUEST (from the channel owner): ${truncate(instructions, 600)}` : '',
    factPack ? `FACT PACK (the only facts this script may state):\n${untrusted('factpack', { checked: factPack.checked, sources: factPack.independentSources }, factPack.facts)}` : '',
    sources.length ? `SOURCES:\n${sourceBlocks.join('\n\n')}` : 'SOURCES: none. Use only "advice" claims; make no factual claims.',
  ].filter(Boolean).join('\n\n');
  return { system, user };
}

function assembleAiPackage({ data, settings, topic, series, sources, provider, model, experiment, timeSensitive, language = settings.audience.language }) {
  const validSourceIds = new Set(sources.map((s) => s.id));
  const claims = data.claims.map((c) => ({ ...c, sourceIds: c.sourceIds.filter((id) => validSourceIds.has(id)) }));
  // A pop-up lands on a word the narration says; one that names another word is dropped, not the script.
  const said = (s) => new Set(cueWords(s.narration).split(' '));
  const scenes = data.scenes.map((s) => {
    const words = said(s);
    const beats = (s.beats ?? []).filter((b) => cueWords(b.word).split(' ').every((w) => words.has(w)));
    const { beats: _given, ...rest } = s;
    return { ...rest, claimIds: s.claimIds.filter((id) => claims.some((c) => c.id === id)), ...(beats.length ? { beats } : {}) };
  });
  const cleanSources = sources.map(({ _ev, ...s }) => s);
  const disclosures = computeDisclosures({ settings, scenes, demoRequired: data.demo.required, notes: data.disclosureNotes });
  const hashtags = data.instagram.hashtags.map((h) => (h.startsWith('#') ? h : `#${h}`).replace(/\s+/g, ''));
  return {
    schemaVersion: 1,
    topic: { title: truncate(topic.title, 120), pillar: topic.pillar, series: series?.name ?? topic.series ?? 'Series', audience: truncate(topic.audience ?? settings.audience.segments.join(', '), 120), problem: data.problem, question: data.question, takeaway: data.takeaway },
    language,
    hooks: data.hooks,
    recommendedHook: data.recommendedHook,
    hookRationale: data.hookRationale,
    scenes,
    demo: data.demo,
    cta: data.cta,
    cover: data.cover,
    sources: cleanSources,
    claims,
    disclosures,
    platforms: {
      youtube: youtubeMeta({ title: data.youtube.title, question: data.question, takeaway: data.takeaway, body: data.youtube.description, sources: cleanSources, disclosures, brand: settings.brand, tags: data.youtube.tags }),
      instagram: instagramMeta({ hook: data.hooks[data.recommendedHook].text, takeaway: data.takeaway, body: data.instagram.caption, cta: data.cta.text, sources: cleanSources, disclosures, hashtags, maxHashtags: settings.publishing.instagram.maxHashtags }),
    },
    timeSensitive,
    experiment,
    generation: { method: 'ai', provider, model, at: nowIso() },
  };
}

/** The end card teases the next planned video — only a real calendar slot within 3 days. */
function withNextTeaser(db, item, pkg) {
  const slot = item.slot_id ? db.get('SELECT date FROM calendar_slots WHERE id = ?', item.slot_id) : null;
  if (!slot) return pkg;
  const next = db.get("SELECT title FROM calendar_slots WHERE date > ? AND date <= date(?, '+3 days') AND topic_id IS NOT NULL AND status != 'skipped' ORDER BY date, slot_index LIMIT 1", slot.date, slot.date);
  if (!next) return pkg;
  return { ...pkg, scenes: pkg.scenes.map((s) => (s.role === 'cta' && s.visual.type === 'cta' ? { ...s, visual: { ...s.visual, sub: truncate(`Next: ${next.title}`, 80) } } : s)) };
}

/**
 * Keep the presenter you chose for this video when the script is redrafted; for a new video,
 * use the default from Setup → Presenter. Your camera/avatar clip is per video, so a new
 * script in those modes waits for the clip that matches it.
 */
function withPresenterChoice(db, settings, item, pkg) {
  const prev = item.current_version_id ? getVersion(db, item.current_version_id).package.presenter : null;
  const mode = prev?.mode ?? settings.presenter.defaultMode;
  if (!mode || mode === 'none') return pkg;
  const keepClip = prev && prev.mode === mode && mode === 'photo';
  const assetId = mode === 'photo' ? (keepClip ? prev.assetId : null) : null;
  const ownVoice = Boolean(db.get("SELECT id FROM assets WHERE content_id = ? AND kind = 'audio_narration' LIMIT 1", item.id));
  // A redrafted script keeps this video's layout, background and look choices; a first camera script takes Setup's look.
  const background = mode === 'camera' ? prev?.background ?? settings.presenter.background : undefined;
  const look = prev?.look ?? (mode === 'camera' && prev?.mode !== 'camera' ? settings.presenter.look : undefined);
  return applyPresenter(pkg, { mode, assetId, focusY: prev?.focusY ?? settings.presenter.focusY, layout: prev?.layout, background, ...(look ? { look } : {}) }, { ownVoice });
}

/**
 * A new script for an AI-voice video is still an AI-voice video (same voice engine and settings, same clips engine, photo or no
 * presenter): it has no picture plan yet, so nothing is made from it until he approves one. The pin to the old sound file is not
 * carried (that sound says the old words). A video that went over to his own camera, avatar clip or narration is not kept so.
 */
export function withAiVoiceKept(db, item, pkg) {
  const prev = item.current_version_id ? getVersion(db, item.current_version_id).package : null;
  const mode = prev ? presenterMode(prev) : null;
  if (!prev?.fullAi || !prev.voice || !['none', 'photo'].includes(mode)) return pkg;
  if (db.get("SELECT id FROM assets WHERE content_id = ? AND kind = 'audio_narration' LIMIT 1", item.id)) return pkg;
  const { narrationAssetId, ...voice } = prev.voice;
  const kept = { ...pkg, ...(mode === 'none' ? { presenter: { ...(pkg.presenter ?? {}), mode: 'none', assetId: null } } : {}), voice, fullAi: prev.fullAi };
  return withDisclosures(kept, { syntheticVoice: true, ...(prev.fullAi.aiClipsEngine ? { aiGeneratedVisuals: true } : {}) });
}

/**
 * A draft picked later (the AI compare) follows what the video is at the moment of the pick, not what it was when the draft was made:
 * the presenter (and his camera or avatar clip), the voice (not the pin to the old sound) and the AI-voice flag are the video's now.
 */
export function followCurrentVoice(db, item, pkg) {
  const prev = item.current_version_id ? getVersion(db, item.current_version_id).package : null;
  const { fullAi, ...bare } = pkg;
  if (!prev) return withAiVoiceKept(db, item, bare);
  const { narrationAssetId, ...voice } = prev.voice ?? {};
  return withAiVoiceKept(db, item, { ...bare, presenter: prev.presenter ?? bare.presenter, ...(prev.voice ? { voice } : {}) });
}

// A news story: time-sensitive, from research or a link he added (not an idea-bank outline, not a monthly recap).
const isNewsStory = (topic) => topic?.kind === 'time_sensitive' && !topic.idea_id && topic.origin !== 'recap';
const hostOf = (url) => {
  try {
    return new URL(url).hostname;
  } catch {
    return String(url).slice(0, 40);
  }
};

/** The story's fact pack, built from its evidence links just before the script (null, with a warning, if it fails). */
async function newsFactPack(topic, evidence, log) {
  try {
    const pack = await buildFactPack(topic.title, evidence);
    const refused = pack.doNotUse.length ? ` (${pack.doNotUse.map((d) => hostOf(d.url)).join(', ')})` : '';
    log(`fact pack: ${usableFacts(pack).length} confirmed fact(s) from ${pack.independentSources} independent source(s); ${pack.doNotUse.length} link(s) not used${refused}`);
    return pack;
  } catch (err) {
    log(`fact pack could not be built (${err.message}): no link of this story is checked, so the script gets no sources (advice only)`, null, 'warn');
    return null;
  }
}

/** The quality report of a news script, with what the fact check and his script rules found (advice; QC enforces facts). */
function withNewsChecks(report, pkg, wordsPerSecond) {
  const facts = (pkg.factCheck?.problems ?? []).map((p) => ({ line: p, phrase: 'fact pack', fix: 'Say it without that number (use the fact pack\'s wording), or cut the line: a news script states only confirmed facts.' }));
  const rules = pkg.language === 'hinglish' ? scriptRules(pkg, { wordsPerSecond }).map((f) => ({ line: f.detail, phrase: f.rule, fix: 'Show the first useful detail by about 5 seconds. Use short chapter labels, complete spoken sentences, varied lines and your own phrasing.' })) : [];
  return { ...report, warnings: [...(report.warnings ?? []), ...facts, ...rules], factCheck: pkg.factCheck ?? null };
}

/** What a script draft of this video starts from (reads only): the item, its topic, the slot's experiment, the idea. */
export function draftContext(db, settings, contentId) {
  const item = getItem(db, contentId);
  const topic = item.topic_id ? db.get('SELECT * FROM topics WHERE id = ?', item.topic_id) : null;
  const slot = item.slot_id ? db.get('SELECT experiment_json FROM calendar_slots WHERE id = ?', item.slot_id) : null;
  const seriesId = topic?.series ?? item.series ?? 'ai-in-30';
  return {
    item, topic, seriesId,
    experiment: parseJson(slot?.experiment_json, null),
    idea: topic?.idea_id ? getIdea(topic.idea_id) : null,
    evidenceIds: parseJson(topic?.evidence_ids_json, []),
    series: settings.series.find((s) => s.id === seriesId) ?? null,
    timeSensitive: topic?.kind === 'time_sensitive',
    preferredHookAngle: getLearningState(db)?.preferredHookAngle ?? null,
    language: item.language || settings.audience.language,
  };
}

/**
 * An AI draft's inputs: its sources (fetched and summarised first; a news story's checked against its fact pack), the
 * experiment it joins and the prompt. Shared by scriptContent and the AI muqabla (src/scripting/compare-script.js).
 */
export async function prepareAiDraft({ db, secrets, settings, ctx, jobId = null, log = () => {}, instructions = null }) {
  const { item, topic, idea, evidenceIds, experiment, seriesId, series, preferredHookAngle, language } = ctx;
  if (evidenceIds.length) await deepenEvidence({ db, secrets, settings, evidenceIds, log, jobId });
  // most valuable first: the prompt shows the first 8 sources (buildSources) and the AI summaries went to the same sources (deepenEvidence)
  const found = evidenceByIds(db, evidenceIds).filter((e) => e.status !== 'retracted').sort(bySourceValue);
  // A news story's script states only fact-pack facts, and a link that did not load (or is not the article) is never
  // one of its sources (25 Oct 2026: a research agent made up 5 of 7 links for one story).
  // If the pack cannot be built at all, no link of the story is checked, so none is used.
  const news = isNewsStory(topic) && found.length > 0;
  const pack = news ? await newsFactPack(topic, found, log) : null;
  const refused = new Set((pack?.doNotUse ?? []).map((d) => linkKey(d.url)));
  const evidence = !news ? found : pack ? found.filter((e) => !refused.has(linkKey(e.url))) : [];
  const sources = buildSources({ idea, evidence });
  const memory = getBrandMemory(db);
  // A calendar slot's experiment, else the running one this video joins (src/learning/experiments-live.js): only an
  // AI draft follows its instruction, so a template draft joins none.
  const live = experiment ? null : assignExperiment(db, item.id);
  const joined = experiment ?? (live ? { id: live.id, variable: live.variable, variant: live.variant } : null);
  const { system, user } = aiPrompts({ settings, memory, series, topic: topic ?? { title: item.title, series: seriesId, pillar: item.pillar }, idea, sources, experiment: joined, experimentInstruction: live?.instruction ?? null, learnedRules: scriptPromptLines(db), instructions, preferredHookAngle, language, wordsPerSecond: measuredPace(db)?.wordsPerSecond ?? null, factPack: pack ? { ...factPackPrompt(pack), checked: pack.checkedAt, independentSources: pack.independentSources } : null });
  return { ...ctx, sources, pack, joined, system, user };
}

/**
 * The package an AI answer ({ data, provider, model }) makes from a prepared draft, before finishPackage, and the hook swap
 * that went into it ({ from, to, warned } or null): the one place the AI changes the writer's own hook choice.
 */
export function packageFromAnswerWithSwap(draft, settings, res) {
  const { item, topic, series, sources, joined, timeSensitive, language, pack } = draft;
  // The AI's recommended hook warns in QC but a sibling passes: file the sibling (no extra AI call).
  const { data, swap } = pickPassingHook(res.data, { experiment: joined });
  const pkg = assembleAiPackage({ data, settings, topic: topic ?? { title: item.title, pillar: item.pillar ?? 'tutorial' }, series, sources, provider: res.provider, model: res.model, experiment: joined, timeSensitive, language });
  return { pkg: pack ? withFactPack(pkg, pack) : pkg, swap };
}

/** The package an AI answer makes from a prepared draft (see packageFromAnswerWithSwap). */
export function packageFromAnswer(draft, settings, res) {
  return packageFromAnswerWithSwap(draft, settings, res).pkg;
}

/** What every new script gets just before it is stored: the recap mark, this video's presenter, the next-video teaser. */
export function finishPackage(db, settings, { item, topic }, pkg) {
  const marked = topic?.origin === 'recap' ? { ...pkg, recap: true } : pkg;
  return withNextTeaser(db, item, withAiVoiceKept(db, item, withPresenterChoice(db, settings, item, marked)));
}

/** The advisory quality report of a script: his script checks; a news script's fact-pack check and script rules too. */
export function scriptQualityReport(pkg, { hinglish, wordsPerSecond }) {
  const report = checkScriptQuality(pkg, { hinglish });
  return pkg.factPack ? withNewsChecks(report, pkg, wordsPerSecond) : report;
}

/** The script a rewrite replaces (to keep his hook). A copy that cannot be read is no reason to stop the rewrite. */
function priorPackage(db, contentId, log) {
  try {
    return currentVersion(db, contentId)?.package ?? null;
  } catch (err) {
    log(`the earlier script could not be read, so no hook of his is carried over: ${err.message}`, null, 'warn');
    return null;
  }
}

export async function scriptContent({ db, secrets, settings, contentId, jobId = null, log = () => {}, instructions = null, actor = 'system' }) {
  const ctx = draftContext(db, settings, contentId);
  const { item, topic, experiment, idea, evidenceIds, seriesId, preferredHookAngle, language } = ctx;

  const prior = priorPackage(db, contentId, log);
  let pkg;
  let createdBy;
  let swap = null; // the hook swap the AI made in this draft (null: none; recorded for Undo once the version is stored)
  // Groq and Cloudflare take public work only: a script from public facts, never his own request or a viewer's question.
  const privacyClass = instructions || topic?.origin === 'audience_question' ? PRIVACY.PRIVATE : PRIVACY.PUBLIC;
  if (aiConfigured(settings, secrets, { privacyClass, task: 'script' })) {
    const draft = await prepareAiDraft({ db, secrets, settings, ctx, jobId, log, instructions });
    const { system, user } = draft;
    // A draft from public facts is public work; his EDITOR REQUEST in the prompt makes it private (src/ai/egress-guard.js).
    const res = await structuredCall({ db, secrets, settings, task: 'script', system, user, schema: aiScriptSchema, schemaName: SCRIPT_SCHEMA_NAME, jobId, contentId, privacyClass: 'public' });
    ({ pkg, swap } = packageFromAnswerWithSwap(draft, settings, res));
    createdBy = `ai:${res.provider}/${res.model}`;
    log(`script drafted by ${createdBy}${res.cached ? ' (cached)' : ''}, $${res.usd.toFixed(4)}`);
  } else if (language !== 'en') {
    throw new MissingRequirementError(`Drafting in ${language} needs an AI provider`, 'Connect Claude (Setup → AI), or write this version yourself with Edit.');
  } else if (idea) {
    pkg = packageFromIdea(idea, settings, { experiment, preferredHookAngle });
    createdBy = 'template';
    log('script assembled from the idea bank (no AI provider configured; $0)');
  } else if (evidenceIds.length) {
    const evidence = evidenceByIds(db, evidenceIds).filter((e) => e.status !== 'retracted');
    pkg = topic.origin === 'recap' ? packageFromRecap(topic, evidence, settings, { experiment }) : packageFromNews(topic, evidence, settings, { experiment });
    createdBy = 'template';
    log('news draft assembled from evidence (template; personalise before approving)');
  } else {
    pkg = skeletonPackage(item.title, settings, seriesId);
    createdBy = 'manual';
    log('no AI provider and no source material: created an [EDIT] skeleton for manual writing', null, 'warn');
  }
  // A rewrite keeps the hook he chose (A6): the AI's own pick is then not in force, so no Undo note for it.
  const kept = keepOwnerHook(pkg, prior);
  if (kept !== pkg) {
    pkg = kept;
    swap = null;
  }
  const version = addVersion(db, contentId, finishPackage(db, settings, ctx, pkg), { createdBy, note: instructions ? `Regenerated: ${truncate(instructions, 120)}` : 'Script drafted', actor });
  // Advisory: the note on the Script screen ("the AI picked this hook") and its Undo. A failure here never blocks the script.
  try {
    recordHookPick(db, { contentId, versionId: version.id, pkg: version.package, swap });
  } catch (err) {
    log(`AI hook pick not recorded (advisory, ignored): ${err.message}`, null, 'warn');
  }
  if (topic) db.run("UPDATE topics SET status = 'selected', updated_at = ? WHERE id = ?", nowIso(), topic.id);

  // Advisory quality report: never throws or blocks — a QC error is silently defaulted.
  let qualityReport;
  try {
    qualityReport = checkScriptQuality(version.package, { hinglish: language === 'hinglish' });
  } catch (err) {
    log(`script quality check error (advisory, ignored): ${err.message}`, null, 'warn');
    qualityReport = { score: 1, warnings: [] };
  }
  if (version.package.factPack) qualityReport = withNewsChecks(qualityReport, version.package, measuredPace(db)?.wordsPerSecond ?? settings.production.wordsPerSecond);

  // qualityReport is returned in the job result (persisted in jobs.result_json by the queue)
  // and is available to the Videos page via the job API.
  return { versionId: version.id, versionNo: version.version_no, createdBy, qualityReport };
}
