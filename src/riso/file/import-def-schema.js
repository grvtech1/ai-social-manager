// Zod schema for reels/<reel>/import/out/import_def.json.
// Every check here mirrors import_packer.py validate_def() and the app's package-schema.js.
// If a constant changes in package-schema.js, update import_packer.py's SchemaConstantsTest too.
import { z } from 'zod';
import { VOICE_RIGHTS, soundIssue, voiceIssues } from './import-facts.js';

// --- Schema constants (mirrored from import_packer.py and package-schema.js) ---
export const MAX_SCENES = 10;        // package-schema.js scenes max(10)
export const MAX_NARRATION = 400;    // package-schema.js narration text(400)
export const MAX_DISCLOSURE_NOTE = 200;
export const MAX_DISCLOSURE_NOTES = 6;
export const MAX_IG_HASHTAGS = 5;
export const MIN_CHAPTER_GAP = 10;   // seconds

export const SCENE_ROLES = /** @type {const} */ (['hook', 'context', 'demo', 'explanation', 'takeaway', 'cta']);
export const CLAIM_TYPES = /** @type {const} */ ([
  'confirmed_fact', 'vendor_claim', 'demonstrated_result', 'prediction', 'rumor', 'advice',
]);
export const HOOK_ANGLES = /** @type {const} */ ([
  'question', 'outcome', 'myth', 'contrast', 'news', 'mistake',
]);
export const HOOK_COUNT = 3;
export const MAX_HOOK_TEXT = 120;
export const MAX_HOOK_RATIONALE = 200;

// --- Helpers ---
const str = (max) => z.string().max(max);
const optStr = (max) => str(max).optional();

// --- Sub-schemas ---
const topicSchema = z.object({
  title: str(200),
  pillar: str(60),
  series: str(100).optional(),
  audience: str(300).optional(),
  problem: str(300).optional(),
  question: str(300).optional(),
  takeaway: str(300).optional(),
}).strict();

const sourceSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]*$/, 'source id must start with a letter and use only a-z, 0-9, -'),
  url: z.string().url().startsWith('https://', 'only https URLs'),
  publisher: str(100),
  title: str(300).optional(),
  publishedAt: z.string().optional(),
  retrievedAt: z.string().optional(),
  trust: z.enum(['community', 'reputable']).optional(),
}).strict();

const claimSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]*$/),
  type: z.enum(CLAIM_TYPES, { message: `type must be one of: ${CLAIM_TYPES.join(', ')}` }),
  sourceIds: z.array(z.string()),
  text: str(500),
}).strict().superRefine((c, ctx) => {
  // Same rule as the app's QC (claims.sourced): an advice claim (our own example) may have no source; a factual one needs one.
  if (c.type !== 'advice' && c.sourceIds.length === 0) {
    ctx.addIssue({ code: 'custom', path: ['sourceIds'], message: `claim ${c.id} (${c.type}) needs at least one source` });
  }
});

const sceneEntrySchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,12}$/, 'scene id: 1-12 chars of a-z, 0-9, hyphen'),
  role: z.enum(SCENE_ROLES, { message: `role must be one of: ${SCENE_ROLES.join(', ')}` }),
  headline: str(200),
  kicker: optStr(100),
  sub: optStr(200),
  claimIds: z.array(z.string()).default([]),
}).passthrough();  // allow extra scene-specific fields

const hookSchema = z.object({
  text: str(MAX_HOOK_TEXT),
  angle: z.enum(HOOK_ANGLES, { message: `angle must be one of: ${HOOK_ANGLES.join(', ')}` }),
  rationale: str(MAX_HOOK_RATIONALE),
}).strict();

const footageAssetSchema = z.object({
  kind: z.string().max(60),
  name: str(300),
  origin: z.string().max(60),
  license: optStr(200),
  usage_rights: z.string().max(60),
  platforms: z.array(z.string()).optional(),
  attribution: optStr(300),
}).passthrough();

// --- Cross-field validators ---

/** Check IG hashtags: list <= 5, caption <= 5, all in caption. Returns list of issue strings. */
export function checkIgHashtags(hashtags, caption) {
  const issues = [];
  if (hashtags.length > MAX_IG_HASHTAGS) {
    issues.push(`IG_HASHTAGS has ${hashtags.length} entries (max ${MAX_IG_HASHTAGS})`);
  }
  const capText = Array.isArray(caption) ? caption.join('\n') : (caption ?? '');
  const capTags = (capText.match(/#\w+/g) ?? []);
  if (capTags.length > MAX_IG_HASHTAGS) {
    issues.push(`IG_CAPTION has ${capTags.length} hashtags (max ${MAX_IG_HASHTAGS})`);
  }
  for (const tag of hashtags) {
    if (!capText.includes(tag)) {
      issues.push(`hashtag ${JSON.stringify(tag)} is in IG_HASHTAGS but not in IG_CAPTION`);
    }
  }
  return issues;
}

/** Check YT chapters appear in ascending order, start at 0:00, >= 10 s apart. Returns issues. */
export function checkYtChapters(ytDescription, chapterStarts) {
  if (!chapterStarts || chapterStarts.length === 0) return [];
  const descText = Array.isArray(ytDescription) ? ytDescription.join('\n') : (ytDescription ?? '');
  const TSTAMP = /^\d+:\d{2}/;
  const chLines = descText.split('\n').map((l) => l.trim()).filter((l) => TSTAMP.test(l));
  const issues = [];
  if (chLines.length === 0) {
    return ['CHAPTER_STARTS is set but no chapter timestamps found in YT_DESCRIPTION'];
  }
  if (!chLines[0].startsWith('0:00')) {
    issues.push(`chapters must start at 0:00 (first found: ${JSON.stringify(chLines[0])})`);
  }
  if (chLines.length < 3) {
    issues.push(`only ${chLines.length} chapter(s) in YT_DESCRIPTION (need at least 3)`);
  }
  const toSecs = (ts) => {
    const parts = ts.split(':').map(Number);
    return parts.length === 3
      ? parts[0] * 3600 + parts[1] * 60 + parts[2]
      : parts[0] * 60 + parts[1];
  };
  const secs = chLines.map((l) => toSecs(TSTAMP.exec(l)[0]));
  for (let i = 1; i < secs.length; i++) {
    const gap = secs[i] - secs[i - 1];
    if (gap < MIN_CHAPTER_GAP) {
      issues.push(`chapter "${chLines[i]}" is ${gap} s after the previous one (need >= ${MIN_CHAPTER_GAP} s)`);
    }
  }
  return issues;
}

/** Check disclosure notes total (voice + custom + music) <= MAX_DISCLOSURE_NOTES. */
export function checkDisclosureNotes(disclosureNotes, voiceNote) {
  const total = 1 + (disclosureNotes?.length ?? 0) + 1; // voice + custom + music
  if (total > MAX_DISCLOSURE_NOTES) {
    return [`disclosure notes total ${total} (max ${MAX_DISCLOSURE_NOTES}): remove ${total - MAX_DISCLOSURE_NOTES}`];
  }
  const issues = [];
  if (voiceNote && voiceNote.length > MAX_DISCLOSURE_NOTE) {
    issues.push(`VOICE_NOTE is ${voiceNote.length} chars (max ${MAX_DISCLOSURE_NOTE})`);
  }
  for (let i = 0; i < (disclosureNotes?.length ?? 0); i++) {
    const n = disclosureNotes[i];
    if (n && n.length > MAX_DISCLOSURE_NOTE) {
      issues.push(`DISCLOSURE_NOTES[${i}] is ${n.length} chars (max ${MAX_DISCLOSURE_NOTE})`);
    }
  }
  return issues;
}

// --- Main schema ---
// Uses superRefine for the cross-field checks so error messages are precise.
export const importDefSchema = z.object({
  NOTE: str(500),
  TOPIC: topicSchema,
  SOURCES: z.array(sourceSchema).min(1),
  CLAIMS: z.array(claimSchema).min(1),
  SCENES: z.record(sceneEntrySchema).superRefine((scenes, ctx) => {
    const count = Object.keys(scenes).length;
    if (count > MAX_SCENES) {
      ctx.addIssue({ code: 'too_big', path: [], message: `${count} scenes (max ${MAX_SCENES})`, type: 'array', maximum: MAX_SCENES, inclusive: true });
    }
  }),
  HOOKS: z.array(hookSchema).length(HOOK_COUNT, `exactly ${HOOK_COUNT} hooks required`),
  HOOK_RATIONALE: str(300),
  CHAPTER_STARTS: z.array(z.tuple([z.union([z.string(), z.number()]), z.string()])).optional(),
  COVER: z.tuple([z.string(), z.number()]),
  COVER_TEXT: str(120),
  CTA_TEXT: optStr(120),
  IG_CAPTION: z.array(z.string()),
  IG_HASHTAGS: z.array(z.string().regex(/^#\w+$/)),
  YT_TITLE: str(100),
  YT_DESCRIPTION: z.array(z.string()),
  YT_TAGS: z.array(z.string()),
  DISCLOSURE_FLAGS: z.record(z.boolean()).optional().default({}),
  DISCLOSURE_NOTES: z.array(str(MAX_DISCLOSURE_NOTE)).optional().default([]),
  VOICE_NOTE: str(MAX_DISCLOSURE_NOTE),
  STOCK: str(300),
  FOOTAGE: z.array(footageAssetSchema).optional().default([]),
  PAGES: z.array(z.tuple([z.string(), z.string().url(), z.string()])).optional().default([]),
  FONTS: z.tuple([z.string(), z.string()]).optional(),
  TIME_SENSITIVE: z.boolean().optional().default(true),
  TIMING_NOTE: optStr(400),
  HOW: str(500),
  TTS_PROVIDER: str(60),
  VOICE_SOURCE: z.enum(Object.keys(VOICE_RIGHTS)),
  VOICE_CONSENT: z.boolean().optional(),
  VOICE_ASSET_NAME: str(300),
  VOICE_LICENSE: str(200),
  MUSIC: z.unknown().optional(),
  SFX: z.unknown().optional(),
  CONTENT_ID: z.string().regex(/^cnt_[a-z0-9]+$/).optional(),
  PAGE_ASSETS: z.array(z.string().regex(/^ast_[a-z0-9]+$/)).optional(),
}).superRefine((d, ctx) => {
  for (const { field, message } of voiceIssues(d)) ctx.addIssue({ code: 'custom', path: [field], message });
  for (const field of ['MUSIC', 'SFX']) {
    const message = soundIssue(d[field], field);
    if (message) ctx.addIssue({ code: 'custom', path: [field], message });
  }
  // IG hashtag cross-checks
  for (const issue of checkIgHashtags(d.IG_HASHTAGS, d.IG_CAPTION)) {
    ctx.addIssue({ code: 'custom', path: ['IG_HASHTAGS'], message: issue });
  }
  // YT chapter cross-checks
  for (const issue of checkYtChapters(d.YT_DESCRIPTION, d.CHAPTER_STARTS)) {
    ctx.addIssue({ code: 'custom', path: ['YT_DESCRIPTION'], message: issue });
  }
  // disclosure notes cross-checks
  for (const issue of checkDisclosureNotes(d.DISCLOSURE_NOTES, d.VOICE_NOTE)) {
    ctx.addIssue({ code: 'custom', path: ['DISCLOSURE_NOTES'], message: issue });
  }
});
