// User settings: defaults (labelled assumptions) deep-merged with stored values, validated by zod.
import { z } from 'zod';
import { readJsonConfig } from '../config.js';
import { TEMPLATE_IDS } from '../imageposts/templates/rules.js';
import { nowIso } from './util.js';
import { invalid } from './errors.js';
import { PROVIDER_IDS, TASK_PICKS, isFreeModelFor, isFreeModelId, providerById, readFallbackChain, readTaskPick } from '../ai/provider-registry.js'; // groq-cf leg: isFreeModelFor, providerById
import { localAiOrigin } from '../ai/local.js';
import { engineReelsSchema } from '../reels/engine-config.js'; // R3-PORT
import { risoReelsSchema } from '../riso/config.js'; // Phase 1

const hex = z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Use a #RRGGBB colour');
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM (24h)');
const platform = z.enum(['youtube', 'instagram', 'facebook']);
const modelId = z.string().min(1).max(80).regex(/^[\w.:/-]+$/, 'A model id has no spaces');
// A per-task AI by name (src/ai/provider-registry.js TASK_PICKS). A value stored before 26 Oct is still read: 'auto'
// and 'agentrouter' (off: its terms forbid content work) both become 'gemini'; the next save stores the name.
const publicTaskProvider = z.preprocess(readTaskPick, z.enum(TASK_PICKS.public));
const privateTaskProvider = z.preprocess(readTaskPick, z.enum(TASK_PICKS.private));

const seriesSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{2,40}$/),
  name: z.string().min(2).max(60),
  pillar: z.enum(['tutorial', 'news', 'experiment']),
  format: z.string().max(40),
  durationSeconds: z.number().int().min(10).max(180),
  needsDemo: z.boolean(),
});

// Suggestions are free-AI only (src/content/edit-propose refuses the Main AI), so the switch cannot be on while AI Edit uses it.
export const SUGGEST_NEEDS_FREE = 'Suggest edits needs AI Edit set to Free';

export const settingsSchema = z.object({
  brand: z.object({
    name: z.string().min(1).max(60),
    positioning: z.string().max(400),
    promise: z.string().max(200),
    tone: z.string().max(200),
    colors: z.object({
      background: hex, surface: hex, primary: hex, accent: hex, text: hex, muted: hex, warning: hex, success: hex, danger: hex,
    }),
    typography: z.object({ latinFont: z.string().max(60), devanagariFont: z.string().max(60) }),
    handles: z.object({ instagram: z.string().max(40), youtube: z.string().max(60) }),
    // Per-topic card style (scope.js contentCategory); Studio → AI Edit can override per video.
    cardStyles: z.object({
      ai_tech_news: z.enum(['blue', 'pink', 'neo']),
      tech_gadget: z.enum(['blue', 'pink', 'neo']),
      ai_tool: z.enum(['blue', 'pink', 'neo']),
      workaround: z.enum(['blue', 'pink', 'neo']),
      other: z.enum(['blue', 'pink', 'neo']),
    }).default({ ai_tech_news: 'blue', tech_gadget: 'blue', ai_tool: 'pink', workaround: 'neo', other: 'blue' }),
  }),
  audience: z.object({
    segments: z.array(z.string().max(60)).max(10),
    skillLevel: z.string().max(60),
    geography: z.string().max(120),
    language: z.enum(['en', 'hi', 'hinglish']),
  }),
  production: z.object({
    style: z.enum(['faceless', 'creator_led']),
    ideasPerDay: z.number().int().min(1).max(3),
    durationTargetSeconds: z.number().int().min(10).max(180),
    durationMinSeconds: z.number().int().min(3).max(180),
    durationMaxSeconds: z.number().int().min(10).max(180),
    wordsPerSecond: z.number().min(1.5).max(4),
    // The published master: "best" = medium crf 18 (measured +2.2 VMAF with the crf 12 intermediates, ~1 min more for
    // a 60 s video), "fast" = the encoder speed in Hardware, crf 20 (as before 18 Oct 2026).
    finalQuality: z.enum(['best', 'fast']),
    voice: z.object({
      provider: z.enum(['kokoro', 'sapi', 'piper', 'openai', 'elevenlabs', 'upload', 'indicf5', 'voxcpm2', 'zonos']),
      kokoroVoice: z.string().regex(/^[a-z]{2}_[a-z]{2,20}$/),
      kokoroSpeed: z.number().min(0.7).max(1.4),
      sapiVoice: z.string().max(80),
      rate: z.number().int().min(-5).max(5),
      piperExe: z.string().max(260),
      piperModel: z.string().max(260),
      openaiModel: z.string().max(60),
      openaiVoice: z.string().max(40),
      elevenlabsVoiceId: z.string().max(60),
      elevenlabsModel: z.string().max(60),
      // IndicF5: the creator's reference clip asset (kind voice_ref) and its transcript.
      // Both are nullable; the voice run checks they are set before uploading.
      indicf5RefAssetId: z.string().regex(/^ast_[0-9a-z]{6,40}$/).nullable(),
      indicf5RefText: z.string().max(500),
      // 29 Oct 2026: pick the clearest take by heard words + fluency instead of the
      // kernel's ASR score alone (src/content/voice-pick.js). OFF by default: when false
      // the stored candidateSet is byte-identical to today.
      smartPick: z.boolean(),
      // 31 Oct 2026: at narration assembly, shorten mid-phrase stops > 0.25 s to 0.25 s
      // and natural pauses (text commas/।) > 0.42 s to 0.42 s (silence only, 15 ms fades).
      // OFF by default — existing renders are byte-identical when this is false.
      smoothPauses: z.boolean(),
    }),
    captions: z.object({
      fontSize: z.number().int().min(40).max(110),
      maxCharsPerLine: z.number().int().min(12).max(40),
      maxLines: z.number().int().min(1).max(3),
      maxWordsPerChunk: z.number().int().min(1).max(8),
      position: z.enum(['lower', 'middle']),
      highlightWord: z.boolean(),
      // How the spoken word stands out (28 Oct 2026, editor Captions step): colour = the active colour (as before),
      // underline, highlighter = a marker box behind it with dark text, box = a dark box with white text, none.
      // paper, slide and pop: the moving looks (public/v5/features/edit/capfx). A new video starts with paper (capfx/new-video.js).
      highlightStyle: z.enum(['colour', 'underline', 'highlighter', 'box', 'none', 'paper', 'slide', 'pop']).default('colour'),
      // The spoken word grows to 108 % then eases back in 80 ms (libass \t tag).
      popScale: z.boolean(),
      // The script's pop-up words and the numbers in the brand's warning colour.
      keyTerms: z.boolean(),
      // Your recordings: show what you actually said (spoken) or the script text (script).
      source: z.enum(['spoken', 'script']),
      // Burned-in caption colours, their own (not the brand's): white words, the spoken word in yellow, the script's key
      // words in cyan (another hue, so the moving yellow still shows on a key word).
      colors: z.object({ text: hex, active: hex, key: hex })
        .default({ text: '#FFFFFF', active: '#FFD23F', key: '#22D3EE' }),
      // chunk = multi-word chunks (classic); kinetic = one word per event with pop-in and accent serif.
      // Default 'chunk' so all existing renders are byte-identical until he switches.
      style: z.enum(['chunk', 'kinetic']).default('chunk'),
      // 29 Oct 2026: Hindi CTC forced alignment — sharper caption word times for Devanagari words.
      // alignedTimes: false by default so all existing renders stay byte-identical (fingerprint unchanged).
      // alignerSource: '' = alignment off; 'slug' = resolved to '<run-owner>/slug' at transcription time;
      //   'owner/slug' = used as given. Points to the notebook that holds ai4bharat/indicwav2vec-hindi weights.
      alignedTimes: z.boolean().default(false),
      alignerSource: z.string().max(120).regex(/^$|^[a-z0-9][a-z0-9-]{2,49}(\/[a-z0-9][a-z0-9-]{2,49})?$/, 'Use owner/slug, a bare Kaggle slug, or empty string').default(''),
      // Kinetic caption options (only used when style = 'kinetic').
      kinetic: z.object({
        // word = one active word only; phrase = active word + next word in grey (adilet style).
        variant: z.enum(['word', 'phrase']).default('phrase'),
        previewNext: z.boolean().default(true),
        // 'cardStyle' resolves the accent from the video's card style (blue/pink/neo); else an explicit hex.
        accent: z.union([z.literal('cardStyle'), hex]).default('cardStyle'),
        // Duration of the entrance scale-pop animation in milliseconds.
        popMs: z.number().int().min(50).max(500).default(120),
        // Instrument Serif renders visually smaller than Inter ExtraBold at the same font size.
        // serifScale is applied to the key-word pop end scale: \fscx115 at default 1.15.
        serifScale: z.number().min(0.8).max(2.0).default(1.15),
      }).default({ variant: 'phrase', previewNext: true, accent: 'cardStyle', popMs: 120, serifScale: 1.15 }),
      // 29 Oct 2026: per-cue face tracking – sample the matte over the whole clip and give each
      // cue the face extent measured during its own window, not a single global median. Off by
      // default so all existing renders keep their byte-identical fingerprints until opted in.
      faceTrack: z.boolean().default(false),
    }),
    safeArea: z.object({
      top: z.number().int().min(0).max(600),
      bottom: z.number().int().min(0).max(800),
      left: z.number().int().min(0).max(300),
      right: z.number().int().min(0).max(300),
    }),
    // none = static slides; subtle = fade per scene; dynamic = progressive reveals, slow zoom, hook slam-in
    motion: z.enum(['none', 'subtle', 'dynamic']),
    progressBar: z.boolean(),
    // Timing for your own recordings: whisper = on-device word timestamps; estimate = word count.
    // Jump cuts: trim pauses longer than maxPause seconds from your recordings.
    tighten: z.object({ enabled: z.boolean(), maxPause: z.number().min(0.2).max(2) }),
    cleanup: z.object({ enabled: z.boolean() }),
    // A soft whoosh as each card or cutaway comes in (generated here, so no licence is needed).
    sfx: z.object({ enabled: z.boolean() }),
    // Screen tutorial mode: blur private details, speed through loading/waiting, steady phone footage.
    screenTutorial: z.object({
      privacyBlur: z.boolean(),
      // Each entry: 2–60 characters, trimmed. Stored as the hash only in analysis; never sent to the cloud.
      alwaysBlur: z.array(z.string().trim().min(2).max(60)).max(20),
      idleSpeedUp: z.boolean(),
      idleMaxSpeed: z.number().int().min(2).max(8),
      stabilize: z.enum(['auto', 'off']),
      followCursor: z.boolean(),
    }),
    // Screen recordings zoom in on each moment of action (a tap, a menu, typing).
    autoZoom: z.boolean().default(true),
    // Cold open: show the video's strongest real visual at t = 0 before the face cut.
    // 'auto' = the app picks the first non-AI clip that shows the payoff; 'off' = no cold open.
    coldOpen: z.enum(['auto', 'off']),
    // Auto punch-in: insert a subtle jump cut inside any stretch over 4 s with no visual change.
    // Off by default (warnings only); turn on after 2–3 videos to judge the effect.
    autoPunchIn: z.boolean(),
    // Cards he puts over his words in the editor (editSettings.inserts) are drawn into new, not yet approved videos.
    // Off by default; `.default(false)` so an older saved settings file still loads.
    editorCards: z.boolean().default(false),
    // Effects on his footage (editSettings.effects, src/footage-fx) are drawn into new videos. Off: not drawn, the data is kept.
    footageEffects: z.boolean().default(true),
    // The effects that put something behind him (a word or a page on his wall, the photo print). They need him cut out of
    // the picture. Off by default: he sees a sample before this is switched on.
    footageHim: z.boolean().default(false),
    // deepgram = Deepgram Nova-3 in the cloud (best on his Hinglish takes; the PC's Whisper is the fallback).
    timing: z.object({ method: z.enum(['deepgram', 'whisper', 'faster-whisper', 'estimate']), whisperModel: z.string().max(120).regex(/^[\w.-]+\/[\w.-]+$/, 'owner/model on Hugging Face') }),
    autoDraftDaysAhead: z.number().int().min(0).max(7),
    // Stop queuing new scripts when this many are already waiting for a camera recording.
    // 0 = never auto-draft. Range 0–20 so a day's backlog is the practical maximum.
    maxWaitingScripts: z.number().int().min(0).max(20),
    scenePadSeconds: z.number().min(0).max(1.5),
    music: z.object({ enabled: z.boolean(), assetId: z.string().max(60), volumeDb: z.number().min(-40).max(-6) }),
  }),
  contentMix: z.object({
    tutorial: z.number().int().min(0).max(100),
    news: z.number().int().min(0).max(100),
    experiment: z.number().int().min(0).max(100),
  }),
  series: z.array(seriesSchema).min(1).max(20),
  publishing: z.object({
    mode: z.enum(['export_only', 'publish_approved', 'auto']),
    platforms: z.array(platform).min(1),
    timezone: z.string().refine((tz) => {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    }, 'Unknown IANA time zone'),
    postTimes: z.object({ youtube: hhmm, instagram: hhmm, facebook: hhmm }),
    missedPolicy: z.enum(['hold_for_review', 'publish_if_within_window', 'skip']),
    missedGraceMinutes: z.number().int().min(0).max(720),
    lateWindowHours: z.number().min(0).max(48),
    freshnessRecheckHours: z.number().min(1).max(168),
    auto: z.object({
      enabled: z.boolean(),
      allowedSeries: z.array(z.string()).max(20),
      maxPerDay: z.number().int().min(0).max(5),
      minEvidenceScore: z.number().min(0).max(1),
      requireQcPass: z.literal(true),
      // Manual QC checks the owner explicitly pre-approves for auto mode (e.g. "disclosure.ai").
      // sources.verified is deliberately excluded: confirming a source is always a human step.
      preAcknowledged: z.array(z.enum(['disclosure.ai', 'assets.voice', 'content.original_value'])).max(3),
    }),
    youtube: z.object({
      privacyStatus: z.enum(['public', 'unlisted', 'private']),
      categoryId: z.string().regex(/^\d{1,3}$/),
      selfDeclaredMadeForKids: z.boolean(),
      notifySubscribers: z.boolean(),
      uploadEarlyWithPublishAt: z.boolean(),
    }),
    instagram: z.object({
      graphVersion: z.string().regex(/^v\d{2}\.0$/),
      shareToFeed: z.boolean(),
      thumbOffsetMs: z.number().int().min(0).max(60000),
      maxHashtags: z.number().int().min(0).max(30),
      uploadMethod: z.enum(['resumable', 'public_url']),
      publicBaseUrl: z.string().max(200).refine((v) => v === '' || /^https:\/\/[^\s/]+/.test(v), 'Must be an https:// URL or empty'),
    }),
    // Facebook Page (src/publishing/facebook.js): Reels and picture posts with a Page token.
    facebook: z.object({
      graphVersion: z.string().regex(/^v\d{2}\.0$/),
    }),
  }),
  research: z.object({
    dailyTime: hhmm,
    // What the channel covers: AI only, or AI and the tech his viewers use (src/research/scope.js).
    scope: z.enum(['ai', 'ai_tech']),
    maxItemsPerSource: z.number().int().min(1).max(50),
    newsMaxAgeDays: z.number().int().min(1).max(60),
    demandProviders: z.array(z.enum(['hn_algolia', 'youtube_search'])),
    trendingMinHnPoints: z.number().int().min(1).max(5000),
    excludeTopics: z.array(z.string().max(80)).max(100),
    competitors: z.array(z.string().max(120)).max(50),
    prioritySourceIds: z.array(z.string()).max(50),
  }),
  ai: z.object({
    provider: z.enum(['template', 'anthropic', 'openai_compatible', 'gemini', 'local']),
    local: z.object({
      baseUrl: z.string().max(100).refine((v) => { try { localAiOrigin(v); return true; } catch { return false; } }, 'Use a plain loopback http origin'),
      model: z.string().max(120).regex(/^[\w./:-]*$/, 'Use an installed model id'),
      contextTokens: z.number().int().min(2048).max(8192),
      maxOutputTokens: z.number().int().min(256).max(3072),
      threads: z.number().int().min(1).max(4),
      timeoutSeconds: z.number().int().min(15).max(600),
    }),
    anthropic: z.object({
      model: z.string().min(3).max(60),
      effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']),
      extractionEffort: z.enum(['low', 'medium', 'high']),
      fallbacks: z.boolean(),
      maxTokens: z.number().int().min(1024).max(64000),
    }),
    openaiCompatible: z.object({
      label: z.string().max(40),
      // The API key is sent to this URL: https only, except a local server on this PC.
      baseUrl: z.string().max(200).refine((v) => /^https:\/\//.test(v) || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(v), 'Use https://, or http:// only for 127.0.0.1 / localhost'),
      model: z.string().max(80),
      inputPerMTok: z.number().min(0).max(1000),
      outputPerMTok: z.number().min(0).max(1000),
    }),
    // Gemini as the main AI (Google's OpenAI-compatible endpoint, your Gemini API key). A free-tier
    // key costs $0; set the rates only if billing is on for that Google project.
    gemini: z.object({
      model: z.string().min(3).max(80),
      // true = a free-tier key (no Google billing): $0. false = billing on: calls wait for rates.
      freeTier: z.boolean(),
      inputPerMTok: z.number().min(0).max(1000),
      outputPerMTok: z.number().min(0).max(1000),
    }),
    cacheResponses: z.boolean(),
    // The most time one AI call may spend trying the free fallback legs in turn (each leg also keeps its own timeout).
    callDeadlineMs: z.number().int().min(30_000).max(900_000),
    // When the primary provider has no credit / is rate-limited, try the free providers in order.
    freeFallbacks: z.boolean(),
    // Override the default model for each free fallback provider.
    fallbackModels: z.object({
      gemini: z.string().max(80),
      github: z.string().max(80),
      // OpenRouter is free-only: a paid id is refused here and again before every call (provider-registry.js).
      openrouter: z.string().max(120).refine(isFreeModelId, 'OpenRouter: only free model ids ending in ":free" ($0)'),
      agentrouter: modelId,
      // groq-cf leg: only ids on the leg's own free list (provider-registry.js allowedModels); also refused again before every call.
      groq: z.string().max(120).refine((v) => isFreeModelFor(providerById('groq'), v), 'Groq: only model ids on the free list'),
      cloudflare: z.string().max(120).refine((v) => isFreeModelFor(providerById('cloudflare'), v), 'Cloudflare: only model ids on the free list'),
    }),
    // The free legs after the main AI, in this order (src/ai/provider-registry.js ids). AgentRouter in it only
    // ever answers public work (src/ai/egress-guard.js).
    // A stored 'agentrouter' or 'github_models' is dropped (the app no longer calls them); how an order left empty by that reads:
    // provider-registry.js readFallbackChain.
    fallbackChain: z.preprocess(readFallbackChain, z.array(z.enum(PROVIDER_IDS)).min(1).max(PROVIDER_IDS.length)
      .refine((ids) => new Set(ids).size === ids.length, 'Each provider once')),
    // Per task, the AI by name (no hidden "auto"): that free leg first, then the rest of the fallback order (a busy
    // pick falls back, src/ai/llm.js). Gemini as the main AI keeps its own path for a Gemini pick.
    taskProviders: z.object({
      ideas: publicTaskProvider,
      extract: publicTaskProvider,
      script: publicTaskProvider,
      imagepost: publicTaskProvider,
      scene: privateTaskProvider,
      comments: privateTaskProvider,
    }),
  }),
  budget: z.object({
    dailyUsd: z.number().min(0).max(1000),
    monthlyUsd: z.number().min(0).max(10000),
    perJobMaxUsd: z.number().min(0).max(100),
  }),
  hardware: z.object({
    workerConcurrency: z.literal(1),
    x264Preset: z.enum(['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium']),
    // The join and the last pass on the video chip (media/encoder.js). Off until a quiet measurement says it pays.
    encoder: z.enum(['auto', 'x264']).default('x264'),
    localInference: z.boolean(),
  }),
  community: z.object({
    fetchComments: z.boolean(),
    draftReplies: z.boolean(),
    // Comment → DM: automatically DM commenters who write a keyword under a Reel. Instagram only.
    keywordDm: z.object({
      enabled: z.boolean(),
      pollMinutes: z.number().int().min(2).max(60),
      maxPerRun: z.number().int().min(1).max(50),
      maxPerHour: z.number().int().min(1).max(200),
      // A day's cap too: a flood of keyword comments must not keep his account sending identical DMs all day.
      maxPerDay: z.number().int().min(1).max(1000),
      gapSeconds: z.number().min(1).max(30),
      // Auto-setup: when true, saving a DM offer for a video auto-enables the rule the moment it publishes on IG.
      autoOnPublish: z.boolean(),
      // Default DM message template. {title} and {link} are substituted when the offer is saved.
      defaultMessage: z.string().min(2).max(900),
      // Default every-comment mode for new rules created via the Studio offer card.
      defaultEveryComment: z.boolean(),
      // The follow ask in each DM with a link: a "Follow karo" button to his profile and this line (asks, never requires).
      followAsk: z.boolean(),
      followLine: z.string().max(150),
      // Line appended to the IG caption when a DM offer is saved (empty = disabled).
      captionCta: z.string().max(150),
    }),
  }),
  analytics: z.object({
    snapshotAgesHours: z.array(z.number().int().min(1).max(2160)).min(1).max(6),
    weeklyReportDay: z.enum(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']),
    weeklyReportTime: hhmm,
    minPostsForComparison: z.number().int().min(2).max(50),
  }),
  backup: z.object({
    keep: z.number().int().min(1).max(60),
    dailyTime: hhmm,
    // The backup folder off this laptop (his Google Drive: src/ops/vault.js). A full path on a drive letter, never a
    // network share: a stored share (from before this check, or a restored database) is reset to '' when settings load,
    // so nothing ever opens it.
    copyToDir: z.string().max(260).refine((v) => v === '' || (/^[a-zA-Z]:[\\/]/.test(v) && !/^[\\/]{2}/.test(v)), 'The backup folder must be a full path on a drive letter (e.g. G:\\My Drive), not a network share'),
    pruneRendersAfterDays: z.number().int().min(3).max(365),
    dbPruneAfterDays: z.number().int().min(30).max(365),
  }),
  // Standing review decisions: accepted once instead of ticking them on every video.
  review: z.object({
    acceptedVoices: z.array(z.string().max(80)).max(20),
    acceptStandardAiDisclosure: z.boolean(),
    // Human-only: QC blocks synthetic voices, AI avatars and AI images in published videos.
    humanOnly: z.boolean(),
  }),
  notifications: z.object({
    telegram: z.object({ enabled: z.boolean(), chatId: z.string().max(40) }),
    notifyOnReview: z.boolean(),
    notifyOnFailure: z.boolean(),
    notifyOnPublish: z.boolean(),
    // "Aaj ka plan" on the phone each morning at 09:00 (src/planning/brief.js); Home shows it either way.
    dailyBrief: z.boolean(),
  }),
  export: z.object({
    carousel: z.boolean(),
    weeklyBundle: z.boolean(),
    weeklyBundleDay: z.enum(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']),
    weeklyBundleTime: hhmm,
  }),
  // Image posts (Instagram carousel / YouTube image post): a daily draft keeps the feed alive between videos.
  // Drafts only: every post still waits for his approval; nothing is published by itself.
  imagePosts: z.object({
    autoDraftPerDay: z.number().int().min(0).max(3),
    autoKinds: z.array(z.enum(['news', 'daily', 'work'])).min(1).max(3),
    maxWaitingForReview: z.number().int().min(1).max(20),
    // 'free' = only the free AIs (the free order, Settings → AI) write posts, whatever the main AI is (the ₹0 rule).
    ai: z.enum(['free', 'main']),
    // His real cut-out photo (an asset of kind creator_cutout): a small round photo on every slide, and big on covers.
    creator: z.object({ assetId: z.string().regex(/^ast_[0-9a-z]{6,40}$/).nullable(), onCover: z.boolean() }),
    // The small "AI ki madad se banaya" / "AI photo" lines on the slides. He may turn them off (his choice, 14 Oct);
    // AI avatar videos keep their own labels regardless.
    aiNote: z.boolean(),
    // The look new posts are made in (src/imageposts/templates): 'auto' picks one that suits the post and differs from
    // the last posts; daily drafts use it too (Auto when the chosen one does not suit the draft's kind).
    template: z.enum(['auto', ...TEMPLATE_IDS]),
    // Phase 09: Short guide, Make one picture, Undo and Export picture. Off = image posts work exactly as before.
    designTools: z.boolean().default(false),
  }),
  // AI Edit (storyboard, chat changes, caption spelling): 'free' = the free Gemini only (the model saved in
  // Setup → AI first, src/ai/edit-ai.js); 'main' = the main AI of Setup → AI (may be paid).
  aiEdit: z.object({
    ai: z.enum(['free', 'main', 'local']),
    // How his takes become one clip: "lines" = each script line's best telling, cut on his voice (review 104's
    // method: slips, hesitations and long pauses out); "points" = one part per point (the older way).
    engine: z.enum(['lines', 'points']),
    // The pause between two pieces from different places in his takes: inside a point, and where a new point starts.
    gapSeconds: z.number().min(0.1).max(0.6),
    pointGapSeconds: z.number().min(0.1).max(0.8),
    // His pace: 1 = as recorded; up to 1.05 (his voice keeps its pitch, his lips stay with it).
    speed: z.number().min(1).max(1.05),
    // The pauses the edit keeps (inside a line, and between pieces), scaled: 1 = review 104's (his face: over 0.8 s
    // kept 0.3 s; over B-roll: over 0.36 s kept 0.22 s; 0.24 s / 0.3 s between pieces).
    pauseScale: z.number().min(0.6).max(1.4),
    // A recording made in the Studio's recorder goes through AI Edit by itself (src/content/recording-route.js): made a
    // take, transcribed on Kaggle, planned line by line and joined; off = it renders as recorded.
    fromRecorder: z.boolean(),
    // R5: "Suggest edits" in the editor (src/content/edit-propose). Off = every suggestion route answers "not enabled".
    proposals: z.boolean().default(false),
    // The first edit after a recording (src/content/recording-start.js): 'all' = from every take, repeats cut and doubts
    // asked; 'newest' = the newest take's words as they are (until the screen for the first edit exists).
    firstEdit: z.enum(['newest', 'all']).default('newest'),
    // P10 E2: "Show pacing hints in the editor" (src/scripting/pacing.js). Off = no panel and the pacing routes answer "switched off".
    pacingHints: z.boolean().default(false),
  }).refine((a) => !(a.proposals && a.ai === 'main'), { message: SUGGEST_NEEDS_FREE, path: ['proposals'] }),
  // Presenter (split screen): your photo or camera clip on top, the clip half below.
  presenter: z.object({
    defaultMode: z.enum(['none', 'photo', 'camera', 'avatar', 'animated']),
    photoAssetId: z.string().max(60),
    focusY: z.number().min(0).max(1),
    // Share of the 1920-px height used by the presenter (the clip half gets the rest).
    presenterHeight: z.number().int().min(640).max(1100),
    speakingIndicator: z.boolean(),
    // Camera/avatar clips: alternate a subtle punch-in at each new point (classic jump-cut edit).
    jumpZoom: z.boolean(),
    // Camera/avatar clips: "face" = face full frame + floating visual cards + white-box hook;
    // "split" = presenter on top, visuals below. Photos always use the split layout.
    cameraLayout: z.enum(['face', 'split']),
    // Half screen: "faceTop" = you on top, the clip below; "clipTop" = the clip on top, you below. Each video may
    // choose its own (Studio → AI Edit).
    splitOrder: z.enum(['faceTop', 'clipTop']),
    // Camera clips: the room as recorded, or you cut out and placed in a designed studio.
    background: z.enum(['original', 'studio']),
    // A new camera video in his own room: review 104's light polish, the same with the room softly out of focus
    // (depth, slower), or as recorded (each video may change it).
    look: z.enum(['polish', 'depth', 'original']),
    // Animated presenter (P4/P5): Muse rig assets and Rhubarb lip-sync tool, both on this PC.
    // '' means the feature is off; both paths are validated at use, not at startup.
    // Set via data/local-tools.json pattern (absolute paths, not UNC).
    animated: z.object({
      rigDir: z.string().max(500),
      rhubarbPath: z.string().max(500),
    }),
  }),
  // Stock clips for the clip half (Pexels: free licence, needs a free API key).
  stock: z.object({ provider: z.enum(['pexels']), orientation: z.enum(['portrait', 'landscape', 'square']), maxClipMB: z.number().int().min(5).max(200) }),
  onboarding: z.object({ completed: z.boolean(), assumptions: z.array(z.string()).max(30) }),
  // Render on a free Kaggle GPU instead of this PC (needs a Kaggle API token in Secrets).
  cloud: z.object({
    enabled: z.boolean(),
    provider: z.enum(['kaggle']),
    accelerator: z.enum(['NvidiaTeslaT4', 'NvidiaTeslaP100', 'none']),
    // Wait this long after a render request so the next recordings join the same batch.
    batchDelayMinutes: z.number().int().min(0).max(120),
    maxWaitMinutes: z.number().int().min(30).max(720),
    fallbackToLaptop: z.boolean(),
    keepOnKaggle: z.boolean(),
    // AI noise removal on your own recordings (ClearVoice MossFormer2) before the usual clean-up.
    voiceEnhance: z.boolean(),
    // Which Kaggle account (1–3, Setup → Secrets) each job type uses; a missing token means account 1.
    accounts: z.object({ render: z.number().int().min(1).max(3), transcribe: z.number().int().min(1).max(3), clips: z.number().int().min(1).max(3), voice: z.number().int().min(1).max(3) }),
    // Kaggle's free GPU per account and week; the meter keeps half an hour back.
    weeklyGpuHours: z.number().int().min(1).max(80),
  }),
  // Free AI B-roll clips (Studio → More tools → AI clips), made by an open model on the Kaggle account for AI clips:
  // which model, the clip sizes (720p: about 10 min of GPU per 5-second clip; 480p: about 6), and one run's limits.
  aiClips: z.object({
    engine: z.enum(['ltx', 'h3', 'h3fast', 'wan']),
    portraitSize: z.enum(['480x832', '720x1280']),
    landscapeSize: z.enum(['832x480', '1280x720']),
    maxPerRun: z.number().int().min(1).max(12),
    maxMinutes: z.number().int().min(60).max(600),
  }),
  // Move engines (src/moves/). html3d: lit 3D pictures (three.js) made in the app's own headless browser by
  // src/moves/engine-html.js. OFF by default: while it is false nothing starts a browser and renders are byte-identical.
  moves: z.object({
    html3d: z.boolean().default(false),
  }).default({ html3d: false }),
  // R4-V2 F1: which interface a browser with no `ui` cookie gets: 1 = the classic pages, 2 = the new frame, 3 = the new screens (src/web/ui-switch.js).
  ui: z.object({ version: z.union([z.literal(1), z.literal(2), z.literal(3)]) }), // 3 = the v5 app, the default
  // R3-PORT: the 3D reel engine (src/reels/). OFF by default; numbers only (bounds in src/reels/engine-config.js).
  engineReels: engineReelsSchema,
  // Phase 1: AI-andar-se series (Riso engine). OFF by default; local paths in data/local-tools.json only.
  risoReels: risoReelsSchema,
});

const DEFAULT_OPS = Object.freeze({
  emergencyStop: false,
  paused: { worker: false, scheduler: false, paidGeneration: false, publishing: false },
});

let defaultsCache = null;
export function defaultSettings() {
  if (!defaultsCache) defaultsCache = readJsonConfig('default-settings.json');
  return structuredClone(defaultsCache);
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** Deep merge returning a new object; arrays and scalars from `patch` replace `base`. */
export function deepMerge(base, patch) {
  if (!isPlainObject(base) || !isPlainObject(patch)) return patch === undefined ? base : structuredClone(patch);
  const out = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    out[k] = isPlainObject(v) && isPlainObject(base[k]) ? deepMerge(base[k], v) : structuredClone(v);
  }
  return out;
}

export function validateSettings(candidate) {
  const parsed = settingsSchema.safeParse(candidate);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    throw invalid(details.some((d) => d.message === SUGGEST_NEEDS_FREE) ? SUGGEST_NEEDS_FREE : 'Settings are invalid', details);
  }
  const s = parsed.data;
  if (s.production.durationMinSeconds >= s.production.durationMaxSeconds) {
    throw invalid('Minimum duration must be lower than maximum duration');
  }
  const mixTotal = s.contentMix.tutorial + s.contentMix.news + s.contentMix.experiment;
  if (mixTotal !== 100) throw invalid(`Content mix must add up to 100 (currently ${mixTotal})`);
  return s;
}

const valueAt = (obj, keys) => keys.reduce((o, k) => (o === null || o === undefined ? undefined : o[k]), obj);

/** A copy of `obj` with the value at `keys` replaced (or removed, for `undefined`). */
function withValueAt(obj, keys, value) {
  const [k, ...rest] = keys;
  const copy = Array.isArray(obj) ? [...obj] : { ...(obj ?? {}) };
  if (rest.length) copy[k] = withValueAt(copy[k], rest, value);
  // A list item is taken out (a deleted index would leave a hole that never validates).
  else if (value === undefined && Array.isArray(copy)) copy.splice(Number(k), 1);
  else if (value === undefined) delete copy[k];
  else copy[k] = structuredClone(value);
  return copy;
}

// Later list items first, so taking one out does not move the others a repair still points at.
const laterFirst = (a, b) => {
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    if (a[i] === b[i]) continue;
    return typeof a[i] === 'number' && typeof b[i] === 'number' ? b[i] - a[i] : String(a[i]).localeCompare(String(b[i]));
  }
  return b.length - a.length;
};

// Each pass repairs every value Zod reports; a value inside a repaired one may surface next pass.
const MAX_REPAIR_PASSES = 5;

// A custom list item has no counterpart at that index in the defaults. If a field inside
// it is invalid, remove that item rather than repeatedly deleting a required field and
// eventually resetting every preference. All problems are still reported and audited.
function repairPath(candidate, defaults, keys) {
  for (let i = 0; i < keys.length; i += 1) {
    const parent = keys.slice(0, i);
    if (typeof keys[i] === 'number' && Array.isArray(valueAt(candidate, parent))
      && valueAt(defaults, keys.slice(0, i + 1)) === undefined) return keys.slice(0, i + 1);
  }
  return keys;
}

/**
 * Stored settings over the defaults, and what had to be repaired. A stored value that no longer
 * validates (e.g. after an upgrade) falls back to its own default only: every other stored value
 * is kept, and each repair is reported as { path, message, stored } instead of happening silently.
 */
export function loadSettings(db) {
  const row = db.get("SELECT value_json FROM settings WHERE key = 'app'");
  const stored = row ? JSON.parse(row.value_json) : {};
  const defaults = defaultSettings();
  let candidate = deepMerge(defaults, stored);
  const problems = [];
  for (let pass = 0; pass < MAX_REPAIR_PASSES; pass += 1) {
    const parsed = settingsSchema.safeParse(candidate);
    if (parsed.success) return { settings: parsed.data, problems };
    const repairs = new Map();
    for (const issue of parsed.error.issues) {
      if (!issue.path.length) return { settings: defaults, problems: [...problems, { path: '', message: issue.message, stored }] };
      const where = issue.path.join('.');
      if (!problems.some((p) => p.path === where)) problems.push({ path: where, message: issue.message, stored: valueAt(stored, issue.path) ?? null });
      const target = repairPath(candidate, defaults, issue.path);
      repairs.set(JSON.stringify(target), target);
    }
    const targets = [...repairs.values()].filter((keys, _, all) => !all.some((other) =>
      other.length < keys.length && other.every((key, i) => key === keys[i])));
    for (const target of targets.sort(laterFirst)) {
      candidate = withValueAt(candidate, target, valueAt(defaults, target));
    }
  }
  return { settings: defaults, problems: [...problems, { path: '', message: 'Stored settings could not be repaired', stored }] };
}

export const getSettings = (db) => loadSettings(db).settings;

export function updateSettings(db, patch, actor = 'user') {
  const { settings, problems } = loadSettings(db);
  const next = validateSettings(deepMerge(settings, patch));
  db.run(
    "INSERT INTO settings (key, value_json, updated_at) VALUES ('app', ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
    JSON.stringify(next),
    nowIso()
  );
  // A repaired value is overwritten by this save: what was stored stays in the audit log.
  db.audit(actor, 'settings.update', 'app', { keys: Object.keys(patch ?? {}), ...(problems.length ? { replaced: problems } : {}) });
  return next;
}

export function getOps(db) {
  const row = db.get("SELECT value_json FROM settings WHERE key = 'ops'");
  return deepMerge(structuredClone(DEFAULT_OPS), row ? JSON.parse(row.value_json) : {});
}

export function updateOps(db, patch, actor = 'user') {
  const next = deepMerge(getOps(db), patch);
  db.run(
    "INSERT INTO settings (key, value_json, updated_at) VALUES ('ops', ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
    JSON.stringify(next),
    nowIso()
  );
  db.audit(actor, 'ops.update', 'ops', patch);
  return next;
}

export function getBrandMemory(db) {
  const row = db.get("SELECT value_json FROM settings WHERE key = 'brand_memory'");
  return row ? JSON.parse(row.value_json) : { notes: '', doList: [], avoidList: [], vocabulary: [] };
}

export function saveBrandMemory(db, memory) {
  const schema = z.object({
    notes: z.string().max(5000),
    doList: z.array(z.string().max(200)).max(50),
    avoidList: z.array(z.string().max(200)).max(50),
    vocabulary: z.array(z.string().max(100)).max(100),
  });
  const parsed = schema.safeParse(memory);
  if (!parsed.success) throw invalid('Brand memory is invalid', parsed.error.issues);
  db.run(
    "INSERT INTO settings (key, value_json, updated_at) VALUES ('brand_memory', ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
    JSON.stringify(parsed.data),
    nowIso()
  );
  return parsed.data;
}
