// The content package: everything needed to render, review and publish one video.
// AI output, template output and manual edits all validate against this one schema.
import { z } from 'zod';

export const CLAIM_TYPES = ['confirmed_fact', 'vendor_claim', 'demonstrated_result', 'prediction', 'rumor', 'advice'];
export const MEDIA_LABELS = ['Real screen recording', 'Real screenshot', 'Illustration', 'AI-generated illustration'];

const text = (max) => z.string().trim().min(1).max(max);
const opt = (max) => z.string().trim().max(max).optional();

export const visualSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('title'), kicker: opt(40), headline: text(120), sub: opt(120) }),
  // marker "letter": items are marked A, B, C… (answer options of a quiz) instead of 1, 2, 3.
  z.object({ type: z.literal('bullets'), heading: text(70), items: z.array(text(80)).min(1).max(4), marker: z.enum(['number', 'letter']).optional() }),
  z.object({
    type: z.literal('compare'),
    heading: opt(60),
    leftLabel: text(24),
    leftText: text(150),
    rightLabel: text(24),
    rightText: text(150),
  }),
  z.object({ type: z.literal('stat'), value: text(14), label: text(90) }),
  z.object({ type: z.literal('flow'), heading: opt(60), steps: z.array(text(48)).min(2).max(4) }),
  z.object({ type: z.literal('prompt'), label: text(30), text: text(260), note: opt(80) }),
  z.object({
    type: z.literal('media'),
    assetId: text(60),
    caption: opt(90),
    label: z.enum(MEDIA_LABELS),
    // Screen recordings: speed up to fit the narration (≤3×), extend the scene, or trim.
    fit: z.enum(['speed', 'extend', 'trim']).optional(),
    clipStart: z.number().min(0).max(3600).optional(),
  }),
  z.object({ type: z.literal('cta'), headline: text(80), sub: opt(80) }),
  // Terminal commands and their output in a monospace font ("$ " lines are commands, "# " comments).
  z.object({ type: z.literal('code'), label: opt(30), lines: z.array(z.string().min(1).max(80).refine(line => line.trim().length > 0, 'Code line cannot be blank')).min(1).max(8), note: opt(90) }),
]);

// What plays for one scene besides the presenter. Default: the scene's own animated visual.
// Stock clips are illustrative; recordings are real demos; "ai" is a clip you generated (e.g.
// Google Veo in Flow), always labelled as AI on screen and on both platforms.
export const BROLL_KINDS = ['visual', 'stock', 'recording', 'ai'];
// A full Veo shot brief (shot, timing, camera, light, continuity, keep-out, sound) runs ~1,300 characters.
export const AI_PROMPT_MAX = 2000;
export const brollSchema = z.object({
  kind: z.enum(BROLL_KINDS),
  assetId: z.string().max(60).optional(),
  // AI clips: the prompt the clip was made from (provenance).
  prompt: z.string().max(AI_PROMPT_MAX).optional(),
});

// A word-timed pop-up ("beat"): `text` appears on screen the moment the narration says `word`.
// keyword = 1–3 big words; number = a figure that counts up (with an optional label);
// check = a ticked item (a scene's checks build a checklist); warn = a caution pill.
export const BEAT_KINDS = ['keyword', 'number', 'check', 'warn'];
export const beatSchema = z.object({
  word: z.string().trim().min(1).max(40),
  text: z.string().trim().min(1).max(28),
  kind: z.enum(BEAT_KINDS).default('keyword'),
  label: z.string().trim().max(36).optional(),
});

export const sceneSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,12}$/),
  role: z.enum(['hook', 'context', 'demo', 'explanation', 'takeaway', 'cta']),
  narration: text(400),
  visual: visualSchema,
  claimIds: z.array(z.string().max(12)).max(5).default([]),
  broll: brollSchema.optional(),
  // Face-first videos: "cutaway" shows this point's visual full screen while your voice goes on
  // (screen steps, long reads); omitted = your face with the visual as a floating card.
  shot: z.enum(['face', 'cutaway']).optional(),
  // Face-first videos: pop-ups for this point; omitted = taken from its visual, numbers and stressed words.
  beats: z.array(beatSchema).max(4).optional(),
  // Face-first videos: "split" shows you on top and this point's clip below (a demo); omitted =
  // split for screen recordings and stock clips, your face full frame otherwise.
  layout: z.enum(['face', 'split']).optional(),
  // A ready-to-paste prompt for an AI clip of this point (written with the script).
  aiPrompt: z.string().max(900).optional(),
  // How to say it (shown in the teleprompter, never on screen): `cue` is the narration marked
  // with / (short pause), // (long pause) and *stressed words*; energy, pace and tone set the line.
  delivery: z.object({
    cue: z.string().trim().max(700).optional(),
    energy: z.enum(['intense', 'high', 'normal', 'calm']).optional(),
    pace: z.enum(['fast', 'normal', 'slow']).optional(),
    tone: z.string().trim().max(40).optional(),
  }).optional(),
}).superRefine((scene, ctx) => {
  if (scene.delivery?.cue && cueWords(scene.delivery.cue) !== cueWords(scene.narration)) {
    ctx.addIssue({ code: 'custom', path: ['delivery', 'cue'], message: 'The delivery cue must say exactly the narration (only / // and *stress* marks added)' });
  }
  const said = new Set(cueWords(scene.narration).split(' '));
  (scene.beats ?? []).forEach((b, i) => {
    if (!cueWords(b.word).split(' ').every((w) => said.has(w))) {
      ctx.addIssue({ code: 'custom', path: ['beats', i, 'word'], message: `"${b.word}" is not in this point's narration: a pop-up appears on a word you say` });
    }
  });
});

/** The words of a narration or a delivery cue, without marks or punctuation (for comparing them). */
export function cueWords(text) {
  return String(text).replace(/(^|\s)\/\/?(?=\s|$)/g, ' ').replace(/\*/g, '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean).join(' ');
}

// Presenter in the top half: none (full-screen visuals), your photo (+ your recorded voice),
// your camera recording, or an AI avatar clip made from your photo (always labelled as AI).
export const PRESENTER_MODES = ['none', 'photo', 'camera', 'avatar'];
// Colour profiles for a camera clip in the studio; "clear" measures and removes lens haze.
export const STUDIO_GRADE_NAMES = ['neutral', 'crisp', 'warm', 'clear'];
export const presenterSchema = z.object({
  mode: z.enum(PRESENTER_MODES),
  assetId: z.string().max(60).nullable().default(null),
  // Where your face centre is in the photo/clip (0 = top, 1 = bottom); the crop keeps it in view.
  focusY: z.number().min(0).max(1).default(0.4),
  // Camera/avatar clips only: "face" = your face full frame with floating visual cards (the
  // format behind the biggest creator reels); "split" = presenter on top, visuals below.
  // Omitted = the default in Setup → Presenter.
  layout: z.enum(['face', 'split']).optional(),
  // Camera clips: the room as recorded, or you cut out and placed in a designed studio.
  background: z.enum(['original', 'studio']).optional(),
  studioGrade: z.enum(STUDIO_GRADE_NAMES).optional(),
  // The studio: a photo of a real-looking studio (a 'studio_backdrop' asset); omitted = the designed one.
  backdrop: z.object({ assetId: z.string().max(60) }).optional(),
});
export const PRESENTER_LAYOUTS = ['face', 'split'];

export const sourceSchema = z.object({
  id: z.string().regex(/^s\d{1,2}$/),
  url: z.string().url().max(500),
  publisher: text(80),
  title: text(200),
  publishedAt: z.string().max(40).nullable(),
  retrievedAt: z.string().max(40).nullable(),
  evidenceId: z.string().max(60).nullable(),
  // Date a person confirmed the cited wording on the live page; null = needs a manual check.
  verifiedAt: z.string().max(40).nullable().default(null),
  // False when a feed item links off its feed's own site: the link is not published.
  linkTrusted: z.boolean().default(true),
});

export const claimSchema = z.object({
  id: z.string().regex(/^c\d{1,2}$/),
  text: text(300),
  type: z.enum(CLAIM_TYPES),
  sourceIds: z.array(z.string()).max(4),
});

export const packageSchema = z.object({
  schemaVersion: z.literal(1),
  topic: z.object({
    title: text(120),
    pillar: z.enum(['tutorial', 'news', 'experiment']),
    series: text(60),
    audience: text(120),
    problem: text(200),
    question: text(200),
    takeaway: text(200),
  }),
  language: z.enum(['en', 'hi', 'hinglish']),
  hooks: z
    .array(z.object({ text: text(120), angle: z.enum(['question', 'outcome', 'myth', 'contrast', 'news', 'mistake']), rationale: text(200) }))
    .length(3),
  recommendedHook: z.number().int().min(0).max(2),
  hookRationale: text(300),
  scenes: z.array(sceneSchema).min(3).max(10),
  // essential = the narration depends on the recording (e.g. a live test); no approval without it.
  demo: z.object({ required: z.boolean(), instructions: z.array(text(200)).max(8), essential: z.boolean().optional() }),
  cta: z.object({ text: text(120), action: z.enum(['follow', 'subscribe', 'comment', 'save', 'share']) }),
  cover: z.object({ text: text(60) }),
  sources: z.array(sourceSchema).max(10),
  claims: z.array(claimSchema).max(12),
  disclosures: z.object({
    syntheticVoice: z.boolean(),
    aiGeneratedVisuals: z.boolean(),
    illustrativeVisuals: z.boolean(),
    // The on-screen presenter is an AI-animated avatar (lip-synced from a photo).
    syntheticPresenter: z.boolean().default(false),
    // The presenter is the creator's AI twin: real footage of him with AI lip movements,
    // speaking an AI clone of his own voice (made with his consent).
    aiTwin: z.boolean().default(false),
    // Realistic AI-generated video clips (e.g. Google Veo) are used as B-roll.
    syntheticVideo: z.boolean().default(false),
    // The room behind a real presenter was replaced by a designed studio background.
    virtualBackground: z.boolean().default(false),
    // Credit line for stock clips used in the clip half (e.g. "Pexels — Jane Doe, Ravi K").
    stockFootage: z.string().max(200).nullable().default(null),
    sponsorship: z.string().max(120).nullable(),
    notes: z.array(z.string().max(200)).max(6),
  }),
  platforms: z.object({
    youtube: z.object({
      title: text(100),
      description: text(4900),
      tags: z.array(z.string().max(60)).max(15),
      // YouTube "altered or synthetic content": realistic depictions of real people/events.
      containsSyntheticMedia: z.boolean().default(false),
    }),
    instagram: z.object({
      caption: text(2200),
      hashtags: z.array(z.string().regex(/^#[\p{L}\p{N}_]{1,60}$/u)).max(30),
      // Instagram "AI info" label (is_ai_generated on the media container).
      isAiGenerated: z.boolean().default(false),
    }),
  }),
  presenter: presenterSchema.optional(),
  timeSensitive: z.boolean(),
  // A monthly recap covers the whole month, so its sources may be up to RECAP_MAX_DAYS old.
  recap: z.boolean().optional(),
  experiment: z.object({ id: z.string().max(60), variable: z.string().max(60), variant: z.string().max(80) }).nullable(),
  generation: z.object({
    method: z.enum(['ai', 'template', 'sample', 'manual']),
    provider: z.string().max(40),
    model: z.string().max(60).nullable(),
    at: z.string().max(40),
  }),
});

export function validatePackage(pkg) {
  const parsed = packageSchema.safeParse(pkg);
  if (!parsed.success) {
    return { ok: false, issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) };
  }
  const p = parsed.data;
  const issues = [];
  const sourceIds = new Set(p.sources.map((s) => s.id));
  const claimIds = new Set(p.claims.map((c) => c.id));
  for (const c of p.claims) {
    for (const sid of c.sourceIds) if (!sourceIds.has(sid)) issues.push({ path: `claims.${c.id}`, message: `references unknown source ${sid}` });
  }
  const sceneIds = new Set();
  for (const s of p.scenes) {
    if (sceneIds.has(s.id)) issues.push({ path: `scenes.${s.id}`, message: 'duplicate scene id' });
    sceneIds.add(s.id);
    for (const cid of s.claimIds) if (!claimIds.has(cid)) issues.push({ path: `scenes.${s.id}`, message: `references unknown claim ${cid}` });
  }
  if (p.scenes[0].role !== 'hook') issues.push({ path: 'scenes.0', message: 'the first scene must be the hook' });
  return issues.length ? { ok: false, issues } : { ok: true, value: p };
}

/** Fields that change pixels or audio. Edits elsewhere (titles, captions) can reuse a render. */
export function renderFingerprintInput(pkg, renderSettings) {
  return {
    language: pkg.language,
    // Presenter and clip choices only enter the fingerprint when used, so existing full-screen
    // renders stay reusable.
    // Pop-ups come from `beats`, else from the stressed words of the delivery cue; layout per point.
    scenes: pkg.scenes.map((s) => ({ id: s.id, narration: s.narration, visual: s.visual, ...(s.broll ? { broll: s.broll } : {}), ...(s.beats ? { beats: s.beats } : {}), ...(s.layout ? { layout: s.layout } : {}), ...(s.delivery?.cue ? { cue: s.delivery.cue } : {}) })),
    ...(pkg.presenter && pkg.presenter.mode !== 'none' ? { presenter: pkg.presenter } : {}),
    cover: pkg.cover,
    disclosures: { illustrativeVisuals: pkg.disclosures.illustrativeVisuals, aiGeneratedVisuals: pkg.disclosures.aiGeneratedVisuals },
    sourcesShown: pkg.sources.map((s) => s.publisher),
    renderSettings,
  };
}
