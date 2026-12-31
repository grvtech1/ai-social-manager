// The content package: everything needed to render, review and publish one video.
// AI output, template output and manual edits all validate against this one schema.
import { z } from 'zod';
import { RANGE_SPEEDS } from '../edit/speed-ranges.js';
import { MIX_RANGE } from '../media/mix-range.js';
import { answerRefSchema, hookChoiceSchema } from './hook-answer.js';
import { isRecordingOrigin } from './recording-origin.js';

// What one point may say, in letters, and how many lines and pieces a take plan holds. A video made from his recording
// keeps a long talk whole: its points are filled up to FULL_POINT, and one point can hold all of them, when he cut the
// others down to nothing (empty-points.js). Every other video keeps the shorter limits (validatePackage).
export const POINT_LIMITS = Object.freeze({ narration: 400, cue: 700, lines: 200, pieces: 120 });
export const FULL_POINT = Object.freeze({ narration: 1600, cue: 2400 });
export const RECORDING_LIMITS = Object.freeze({ narration: 16500, cue: 25000, lines: 400, pieces: 400 });
/** The fewest points of a video that is not made from his recording. */
const MIN_POINTS = 3;

export const CLAIM_TYPES = ['confirmed_fact', 'vendor_claim', 'demonstrated_result', 'prediction', 'rumor', 'advice'];
export const MEDIA_LABELS = ['Real screen recording', 'Real screenshot', 'Illustration', 'AI-generated illustration'];

const text = (max) => z.string().trim().min(1).max(max);
const opt = (max) => z.string().trim().max(max).optional();

// A hand-made caption tied to the source words it stands on (src/edit/caption-anchors.js): the point, the take, the first and
// last saved word, the span's times (transcript clock), the words as heard (to find them in another take) and his lead / lag
// in seconds. `review` + `why`: the app could not keep it on all its words without doubt; `why` is the sentence he reads, and the mark goes when the words are back.
export const captionAnchorSchema = z.object({
  sceneId: text(12), takeId: text(60), firstWord: z.number().int().min(0).max(12000), lastWord: z.number().int().min(0).max(12000),
  from: z.number().min(0).max(36000), to: z.number().min(0).max(36000), heard: z.string().max(300),
  lead: z.number().min(-5).max(5), lag: z.number().min(-5).max(5), review: z.literal(true).optional(), why: opt(300),
}).strict().refine(a => a.lastWord >= a.firstWord && a.to > a.from, 'A caption anchor names a run of words');
const cueShape = { id: opt(60), start: z.number().min(0).max(36000), end: z.number().min(0).max(36000), text: text(400) };
const endsAfterStart = [c => c.end > c.start, 'A caption must end after it starts'];
/** A caption as a client may send it (no anchor: the server writes that). */
export const captionCueInput = z.object(cueShape).strict().refine(...endsAfterStart);
const captionCue = z.object({ ...cueShape, anchor: captionAnchorSchema.optional() }).strict().refine(...endsAfterStart);

// What one sentence shows on screen instead of the script's words, or no caption at all, or when it shows (`shift`: tenths of a
// second, earlier below 0) (src/content/caption-lines.js).
export const MAX_CAPTION_SHIFT = 5;
const captionShift = z.number().int().min(-MAX_CAPTION_SHIFT).max(MAX_CAPTION_SHIFT).refine(n => n !== 0, 'A caption move of nothing is not stored');
// `from` is empty where nobody understood what he says (src/edit/unheard.js): there his words are the only caption.
const captionLineSchema = z.object({ lineId: text(60), was: text(400), from: z.string().trim().max(400).optional(), text: text(400).optional(), hide: z.literal(true).optional(), shift: captionShift.optional() }).strict()
  .refine(l => l.hide || l.shift !== undefined || (l.text && l.from !== undefined), 'A caption change names its new words, hides the caption or moves it');

// An effect on his footage over a run of his words (src/content/edit-effects.js). The data layer knows no effect: `params`
// is the effect's own small plain object, read by the engine (src/footage-fx/registry.js), so an effect of a newer app, or one
// this app does not know, still opens.
export const MAX_EFFECTS = 12;
const MAX_PARAM_BYTES = 4096;
// a few levels and no deeper: the schema is built level by level, so a very deep input is refused and never recursed into
const PARAM_LEVELS = 4;
const paramScalar = z.union([z.number().finite(), z.string().max(200), z.boolean()]);
const paramLevel = (inner) => z.union([paramScalar, z.array(inner).max(50), z.record(z.string().max(40), inner)]);
const paramValue = Array.from({ length: PARAM_LEVELS }).reduce(paramLevel, paramScalar);
export const effectParamsSchema = z.record(z.string().max(40), paramValue)
  .refine((p) => Buffer.byteLength(JSON.stringify(p)) <= MAX_PARAM_BYTES, 'The settings of an effect are too big');
export const effectNameSchema = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/);
const footageEffectSchema = z.object({
  id: text(12), effect: effectNameSchema, v: z.number().int().min(1).max(999), anchor: captionAnchorSchema, params: effectParamsSchema,
  by: z.enum(['owner', 'rules', 'ai']), why: opt(160),
}).strict();
const mixLevel = ({ min, max }) => z.number().finite().min(min).max(max).optional();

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
    clipEnd: z.number().min(0).max(3600).optional(),
  }),
  z.object({ type: z.literal('cta'), headline: text(80), sub: opt(80) }),
  // Terminal commands and their output in a monospace font ("$ " lines are commands, "# " comments).
  z.object({ type: z.literal('code'), label: opt(30), lines: z.array(z.string().min(1).max(80).refine(line => line.trim().length > 0, 'Code line cannot be blank')).min(1).max(8), note: opt(90) }),
]);

// What plays for one scene besides the presenter. Default: the scene's own animated visual.
// Stock clips are illustrative; recordings are real demos; "ai" is a clip you generated (e.g.
// Google Veo in Flow), always labelled as AI on screen and on both platforms.
// "page" is a real web page (a still captured with every word on it, src/media/page-capture.js):
// the lines he talks about are highlighted as he says them, with optional stamps ("Spam folder").
// "motion" is an animated card (src/media/motion-cards.js): a big date, the rules with the one that
// was missing, a timeline, what people hand an AI agent, the closing question; each part on its word.
export const BROLL_KINDS = ['visual', 'stock', 'recording', 'ai', 'page', 'motion'];
// A full Veo shot brief (shot, timing, camera, light, continuity, keep-out, sound) runs ~1,300 characters.
export const AI_PROMPT_MAX = 2000;
export const PAGE_STAMP_KINDS = ['ok', 'no', 'warn'];
// What a page clip shows: lines of the captured page to highlight (each optionally started on a
// word he says, else spread over the point), stamps after a highlight, the source label, and what
// is hidden (photos on the page; form fields the live page filled in, such as today's date).
// Optionally a re-creation of what a source says was done on the page (tagged "Re-creation" on
// screen): `type` puts text into one of its form fields (by its number in the capture), `click`
// presses a button (by its label), with a stamp beside it ("Submitted").
export const pageBrollSchema = z.object({
  sourceId: z.string().regex(/^s\d{1,2}$/).optional(),
  marks: z.array(z.object({
    text: z.string().trim().min(2).max(300),
    word: z.string().trim().min(1).max(40).optional(),
    // Which occurrence, when the line is on the page more than once: the word index chosen on the still.
    near: z.number().int().min(0).max(20000).optional(),
    // "box": a glowing box round it instead of the highlighter (a button or a link: "Submit a Tip").
    style: z.enum(['marker', 'box']).optional(),
  })).max(4).default([]),
  stamps: z.array(z.object({
    text: z.string().trim().min(1).max(28),
    kind: z.enum(PAGE_STAMP_KINDS).default('ok'),
    word: z.string().trim().min(1).max(40).optional(),
    mark: z.number().int().min(0).max(3).optional(),
  })).max(2).default([]),
  type: z.object({
    field: z.number().int().min(0).max(199),
    text: z.string().trim().min(2).max(400),
    word: z.string().trim().min(1).max(40).optional(),
  }).optional(),
  click: z.object({
    text: z.string().trim().min(1).max(60),
    word: z.string().trim().min(1).max(40).optional(),
    stamp: z.object({ text: z.string().trim().min(1).max(28), kind: z.enum(PAGE_STAMP_KINDS).default('warn') }).optional(),
  }).optional(),
  chip: z.string().trim().max(60).optional(),
  blurImages: z.boolean().default(true),
  coverFields: z.boolean().default(true),
  blur: z.array(z.string().trim().min(2).max(200)).max(6).optional(),
});
// Icons a motion card's "access" tiles may show (lucide names in src/imageposts/icons.js).
export const MOTION_ICONS = ['mail', 'globe', 'file-text', 'wallet', 'message-square', 'calendar', 'camera', 'image', 'smartphone', 'laptop', 'users', 'user', 'key-round', 'lock', 'mic', 'map', 'shopping-cart', 'receipt', 'bot', 'code', 'server', 'notebook-pen'];
const said = z.string().trim().min(1).max(40).optional();
const motionCommon = { sourceId: z.string().regex(/^s\d{1,2}$/).optional(), chip: z.string().trim().max(60).optional() };
export const motionSchema = z.discriminatedUnion('type', [
  // A big statement: "18 July", "2 mahine", "₹1 lakh".
  z.object({ type: z.literal('big'), kicker: z.string().trim().max(40).optional(), value: z.string().trim().min(1).max(24), sub: z.string().trim().max(80).optional(), word: said, ...motionCommon }),
  // Rules as a source lists them; the one that was missing arrives dashed, its tag ("Likha hi nahi tha") with a buzz.
  z.object({ type: z.literal('rules'), title: z.string().trim().min(1).max(40), items: z.array(z.object({
    text: z.string().trim().min(2).max(40), word: said, missing: z.boolean().default(false), tag: z.string().trim().max(24).optional(), tagWord: said,
  })).min(2).max(5), ...motionCommon }),
  // Dates on a line, lit as he says them; a bracket shows the gap between two of them.
  z.object({ type: z.literal('timeline'), events: z.array(z.object({ date: z.string().trim().min(1).max(16), what: z.string().trim().min(1).max(40), word: said })).min(2).max(4),
    gap: z.object({ from: z.number().int().min(0).max(3), to: z.number().int().min(1).max(3), text: z.string().trim().min(1).max(20), word: said }).optional(), ...motionCommon }),
  // What people hand an AI agent: tiles light as he names them, a risky one turns red, a warning last.
  z.object({ type: z.literal('access'), title: z.string().trim().min(1).max(40), items: z.array(z.object({
    label: z.string().trim().min(1).max(16), icon: z.enum(MOTION_ICONS), word: said, hot: z.boolean().default(false), hotWord: said,
  })).min(2).max(6), warn: z.object({ text: z.string().trim().min(1).max(30), word: said }).optional(), ...motionCommon }),
  // A source's sentence word for word, highlighted as he says it (when its page cannot be shown); who said it, optional.
  z.object({ type: z.literal('quote'), text: z.string().trim().min(2).max(200), who: z.string().trim().max(60).optional(), word: said, ...motionCommon }),
  // The closing question (a *word* in the accent colour) and the call to comment; the sources named under it.
  z.object({ type: z.literal('end'), question: z.string().trim().min(2).max(90), cta: z.string().trim().max(40).optional(), word: said, ...motionCommon }),
]).superRefine((m, ctx) => {
  if (m.type === 'timeline' && m.gap && !(m.gap.from < m.gap.to && m.gap.to < m.events.length)) ctx.addIssue({ code: 'custom', path: ['gap'], message: 'The bracket joins two of the dates, the earlier one first' });
  if (m.type === 'quote' && !m.sourceId) ctx.addIssue({ code: 'custom', path: ['sourceId'], message: 'A quote card names the source it quotes' });
});

// The storyboard's catalog (AI Edit plan, stage 2): what the screen shows while he says a point.
export const STORY_KINDS = ['face', 'page', 'quote', 'big', 'rules', 'timeline', 'access', 'end'];
// What the storyboard chose for each point and why (the choice itself is the point's clip and
// layout); approvedAt is set when he approves it. A point he changes later keeps its old reason here.
export const storyboardSchema = z.object({
  madeAt: z.string().max(40),
  by: z.string().max(120),
  approvedAt: z.string().max(40).nullable(),
  // The plan the approval covered (src/content/plan-approval.js); absent on an approval from before it existed.
  approvedHash: z.string().max(64).optional(),
  // The plan changed after that approval: it stays over, also when a later edit gives the same plan again.
  over: z.boolean().optional(),
  // Each scene as it was approved, so a later change can be named ("Scene 3 changed").
  approvedScenes: z.array(z.object({ id: z.string().max(40), hash: z.string().max(64) })).max(20).optional(),
  // The run his approval waits for (a voice or AI clips run) and whether it failed: src/content/approval-step.js. Not part of what he approved.
  waiting: z.object({ kind: z.enum(['voice', 'clips']), runId: z.string().max(60), failed: z.boolean().optional() }).optional(),
  scenes: z.array(z.object({
    sceneId: z.string().max(40),
    kind: z.enum(STORY_KINDS),
    by: z.enum(['ai', 'rules', 'owner']),
    why: z.string().max(200),
    notes: z.array(z.string().max(300)).max(8),
  })).max(12),
});

/** Everything a motion card puts on screen as text (QC scans it for private details; the storyboard checks its facts). */
export const motionTexts = (m) => [m.kicker, m.value, m.sub, m.title, m.question, m.cta, m.text, m.who, m.chip,
  ...(m.items ?? []).flatMap((it) => [it.text, it.tag, it.label]), ...(m.events ?? []).flatMap((e) => [e.date, e.what]), m.gap?.text, m.warn?.text].filter(Boolean);

// The plan for joining his takes (AI Edit plan, stage 4; src/content/take-plan.js): for each point the
// part of a take it uses (seconds on that take's clock), the words he added that stay or go, and the
// other attempts he may switch to. takeId null: no take has the point.
const runSchema = z.object({ start: z.number().min(0), end: z.number().min(0), text: z.string().max(200) });
// How an attempt says its line, measured from the transcript: the share of the line's words, whether it
// is finished, its fillers and repeats, and the script words it misses.
const saidSchema = z.object({
  coverage: z.number().min(0).max(1), ended: z.boolean(), fillers: z.number().int().min(0).max(99), repeats: z.number().int().min(0).max(99),
  missing: z.array(z.string().max(40)).max(20),
  // Where this PC measured his face: the share of the attempt with his eyes on the lens, and shut.
  onLens: z.number().min(0).max(1).optional(), shut: z.number().min(0).max(1).optional(),
});
// The lines engine (src/content/story-plan.js): each script line kept from its best telling (take, seconds on its
// transcript's clock), missing — a missing line waits for his decision ('leave': he leaves it out) — or dropped (a
// take holds it, he left it out: 'drop', until he puts it back), the pieces to cut (neighbouring lines of one take;
// what to cut out of them and why) and the tellings left out, with why.
const storyLineSchema = z.object({
  id: z.string().max(60),
  sceneId: z.string().max(40),
  text: z.string().max(400),
  status: z.enum(['kept', 'missing', 'dropped']),
  takeId: z.string().max(60).optional(),
  start: z.number().min(0).optional(),
  end: z.number().min(0).optional(),
  coverage: z.number().min(0).max(1).optional(),
  why: z.string().max(200),
  decision: z.enum(['leave', 'drop']).optional(),
  // Words that change what the line says (src/edit/meaning.js), for him to hear: added, missing, or said right beside it and cut.
  check: z.object({
    kind: z.enum(['added', 'missing', 'cut']), text: z.string().max(200),
    other: z.object({ takeId: z.string().max(60), start: z.number().min(0), end: z.number().min(0) }).optional(), // in this later telling, not the one used
  }).optional(),
});
const cutoutSchema = z.object({
  start: z.number().min(0), end: z.number().min(0), text: z.string().max(200), why: z.string().max(60),
  alt: z.object({ start: z.number().min(0), end: z.number().min(0), text: z.string().max(200) }).optional(),
});
const wordIndex = z.number().int().min(0).max(12000);
const wordRangeSchema = z.object({ firstWord: wordIndex, lastWord: wordIndex, from: z.number().min(0).max(36000), to: z.number().min(0).max(36000) }).strict()
  .refine(r => r.lastWord >= r.firstWord && r.to > r.from, 'A word range must end after it starts');
/** Characters: the credits of ten files and more. A licence that asks for one wants it whole. */
export const MAX_FILE_CREDIT = 1000;
/** The most speed ranges a video holds (all takes together). */
export const MAX_SPEED_RANGES = 100;
/** The most words all speed ranges of a video cover together: 120 for each range it may hold. */
export const MAX_SPEED_WORDS = MAX_SPEED_RANGES * 120;
const rangeSpeed = z.union(RANGE_SPEEDS.map((s) => z.literal(s)));
/** The looks an insert over his words can have (P1C). `file`: his own clip or picture over the words. */
export const INSERT_LOOKS = Object.freeze(['text', '3d', 'screen', 'paper', 'file']);
/** Where his clip or picture stands: over the whole picture, above him, or as a paper print. */
export const OVER_PLACES = Object.freeze(['full', 'above', 'print']);
/** The file of an insert, the second of it the first word starts with, and the place. */
export const insertFileSchema = z.object({ assetId: text(60), start: z.number().min(0).max(36000), place: z.enum(OVER_PLACES) }).strict();
/** A file belongs to the look `file` and to no other, and carries no words of a card. */
export const fileFitsLook = (i) => (i.look === 'file' ? i.file !== undefined && i.text === undefined : i.file === undefined);
const insertSchema = z.object({
  takeId: text(60), fromWord: wordIndex, toWord: wordIndex, from: z.number().min(0).max(36000), to: z.number().min(0).max(36000),
  look: z.enum(INSERT_LOOKS), by: z.enum(['owner', 'rules', 'ai']), why: z.string().max(160).optional(), text: z.string().max(120).optional(), file: insertFileSchema.optional(),
}).strict().refine(r => r.toWord >= r.fromWord && r.to > r.from, 'An insert must end after it starts').refine(fileFitsLook, 'An insert with a file holds the file and no words');
export const takePlanSchema = z.object({
  madeAt: z.string().max(40),
  by: z.string().max(120),
  engine: z.enum(['points', 'lines']).optional(),
  // His pace for this video's join (1 = as recorded, up to 1.05); omitted = Setup's.
  speed: z.number().min(1).max(1.05).optional(),
  // The pauses kept between his sentences for this video (x0.6 to x1.4, as Setup's learned pauses); omitted = Setup's.
  pauseScale: z.number().min(0.6).max(1.4).optional(),
  // ...and over his face or over B-roll on their own (each omitted = pauseScale).
  pauseScales: z.object({ face: z.number().min(0.6).max(1.4).optional(), broll: z.number().min(0.6).max(1.4).optional() }).strict().optional(),
  // Which pauses a video made from his recording is joined with, before those scales (pause-rule.js); omitted = read from its clip.
  pauseRule: z.enum(['tight', 'loose']).optional(),
  // Editor decisions belong to this package, never to an original take's asset metadata.
  takeExcludes: z.array(z.object({ takeId: text(60), ranges: z.array(z.object({ from: z.number().min(0).max(36000), to: z.number().min(0).max(36000) }).strict().refine(r => r.to > r.from, 'An exclusion must end after it starts')).max(100) }).strict()).max(30).optional(),
  lineChoices: z.array(z.object({ lineId: text(60), takeId: text(60), start: z.number().min(0).max(36000), end: z.number().min(0).max(36000) }).strict().refine(r => r.end > r.start, 'A line choice must end after it starts')).max(RECORDING_LIMITS.lines).optional(),
  // P1C: single words he cut inside kept lines (indices in the take's saved words, and their times on its transcript clock).
  // The join cuts them out of the pieces AFTER the line finder (src/edit/word-cuts.js), so a cut word never hides its line.
  wordCuts: z.array(z.object({ takeId: text(60), ranges: z.array(wordRangeSchema).min(1).max(100) }).strict()).min(1).max(30).optional(),
  // Phase 1: parts he chose to play faster (`speed.range`): the same word range as a cut, at 1.15x, 1.2x or 1.25x. The
  // join plays each at its own speed instead of the pace (src/edit/speed-ranges.js); no two of one take overlap.
  speedRanges: z.array(z.object({ takeId: text(60), firstWord: wordIndex, lastWord: wordIndex, from: z.number().min(0).max(36000), to: z.number().min(0).max(36000), speed: rangeSpeed }).strict()
    .refine(r => r.lastWord >= r.firstWord && r.to > r.from, 'A speed range must end after it starts')).min(1).max(MAX_SPEED_RANGES).optional(),
  lines: z.array(storyLineSchema).max(RECORDING_LIMITS.lines).optional(),
  // The first edit (recording-package.js packageFromTakes): the lines it asks him about, and the tellings of one thing.
  // `kept`: he was asked and keeps the line, so it is not asked again. 'unheard' (nobody understood what he says there) is asked while
  // the line is out; `cut`: he leaves it out.
  marks: z.array(z.object({ lineId: text(60), ask: z.enum(['again', 'side', 'fact', 'unheard']), like: text(60).optional(), facts: z.array(z.string().max(60)).max(20).optional(), kept: z.literal(true).optional(), cut: z.literal(true).optional() }).strict()).max(RECORDING_LIMITS.lines).optional(),
  // The lines the first edit cut by itself: why, and the staying line that says it again.
  cuts: z.array(z.object({ lineId: text(60), why: z.enum(['again', 'broke', 'filler']), like: text(60).optional() }).strict()).max(RECORDING_LIMITS.lines).optional(),
  // The short version beside the full one (src/edit/short-version.js): the lines it leaves out (`once`: nobody knows another telling), and `cut`:
  // those that are out for it now, so that the full one brings back exactly these. `none`: the AI's answer held no good one. `check`: what he should look at, `at`: in which line.
  short: z.object({ out: z.array(z.object({ lineId: text(60), once: z.literal(true).optional() }).strict()).min(1).max(RECORDING_LIMITS.lines).optional(), cut: z.array(z.object({ lineId: text(60) }).strict()).max(RECORDING_LIMITS.lines).optional(), none: z.literal(true).optional(), check: z.enum(['early', 'unanswered', 'left', 'unknown']).optional(), at: text(60).optional() }).strict().optional(),
  tellings: z.array(z.array(z.object({ lineId: text(60), takeId: text(60), firstWord: wordIndex, lastWord: wordIndex }).strict()).min(2).max(RECORDING_LIMITS.lines)).max(RECORDING_LIMITS.lines / 2).optional(),
  pieces: z.array(z.object({ takeId: z.string().max(60), start: z.number().min(0), end: z.number().min(0), lineIds: z.array(z.string().max(60)).max(100), cutouts: z.array(cutoutSchema).max(30) })).max(RECORDING_LIMITS.pieces).optional(),
  leftOut: z.array(z.object({ lineId: z.string().max(60), takeId: z.string().max(60), start: z.number().min(0), end: z.number().min(0), why: z.string().max(60) })).max(200).optional(),
  points: z.array(z.object({
    sceneId: z.string().max(40),
    takeId: z.string().max(60).nullable(),
    start: z.number().min(0),
    end: z.number().min(0),
    score: z.number().min(0).max(1),
    why: z.string().max(200),
    added: z.array(runSchema).max(10),
    drop: z.array(runSchema).max(10),
    alternatives: z.array(z.object({ takeId: z.string().max(60), start: z.number().min(0), end: z.number().min(0), score: z.number().min(0).max(1), added: z.array(runSchema).max(10), said: saidSchema.optional() })).max(3),
    said: saidSchema.optional(),
  })).max(12),
});

/** Every spoken word a motion card waits for, with where it sits in the card (for messages). */
export function motionWords(m) {
  if (!m) return [];
  const out = [];
  const add = (word, path) => { if (word) out.push({ word, path }); };
  add(m.word, ['word']);
  (m.items ?? []).forEach((it, i) => { add(it.word, ['items', i, 'word']); add(it.tagWord, ['items', i, 'tagWord']); add(it.hotWord, ['items', i, 'hotWord']); });
  (m.events ?? []).forEach((e, i) => add(e.word, ['events', i, 'word']));
  add(m.gap?.word, ['gap', 'word']);
  add(m.warn?.word, ['warn', 'word']);
  return out;
}

export const brollSchema = z.object({
  kind: z.enum(BROLL_KINDS),
  assetId: z.string().max(60).optional(),
  clipStart: z.number().min(0).max(3600).optional(),
  clipEnd: z.number().min(0).max(3600).optional(),
  // AI clips: the prompt the clip was made from (provenance).
  prompt: z.string().max(AI_PROMPT_MAX).optional(),
  page: pageBrollSchema.optional(),
  motion: motionSchema.optional(),
}).superRefine((b, ctx) => {
  if (b.clipEnd !== undefined && b.clipEnd <= (b.clipStart ?? 0)) ctx.addIssue({code:'custom',path:['clipEnd'],message:'A source clip must end after it starts'});
  if ((b.clipStart !== undefined || b.clipEnd !== undefined) && !['stock','recording','ai'].includes(b.kind)) ctx.addIssue({code:'custom',path:['clipStart'],message:'Only source video clips have in/out points'});
  if (b.kind === 'motion' && !b.motion) ctx.addIssue({ code: 'custom', path: ['motion'], message: 'A motion card needs what it shows' });
  if (b.kind !== 'page') return;
  if (!b.assetId) ctx.addIssue({ code: 'custom', path: ['assetId'], message: 'A page clip needs its captured page' });
  if (!b.page || (!b.page.marks.length && !b.page.stamps.length && !b.page.type && !b.page.click)) ctx.addIssue({ code: 'custom', path: ['page'], message: 'A page clip needs at least one line to highlight (or a stamp, typing or a click)' });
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
  narration: text(RECORDING_LIMITS.narration),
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
    cue: z.string().trim().max(RECORDING_LIMITS.cue).optional(),
    energy: z.enum(['intense', 'high', 'normal', 'calm']).optional(),
    pace: z.enum(['fast', 'normal', 'slow']).optional(),
    tone: z.string().trim().max(40).optional(),
  }).optional(),
}).superRefine((scene, ctx) => {
  if (scene.visual.type === 'media' && scene.visual.clipEnd !== undefined && scene.visual.clipEnd <= (scene.visual.clipStart ?? 0)) ctx.addIssue({code:'custom',path:['visual','clipEnd'],message:'A source clip must end after it starts'});
  if (scene.delivery?.cue && cueWords(scene.delivery.cue) !== cueWords(scene.narration)) {
    ctx.addIssue({ code: 'custom', path: ['delivery', 'cue'], message: 'The delivery cue must say exactly the narration (only / // and *stress* marks added)' });
  }
  const said = new Set(cueWords(scene.narration).split(' '));
  (scene.beats ?? []).forEach((b, i) => {
    if (!cueWords(b.word).split(' ').every((w) => said.has(w))) {
      ctx.addIssue({ code: 'custom', path: ['beats', i, 'word'], message: `"${b.word}" is not in this point's narration: a pop-up appears on a word you say` });
    }
  });
  // A page highlight, stamp, typing or click starts on a word he says.
  const page = scene.broll?.kind === 'page' ? scene.broll.page : null;
  const onWord = (word, path) => {
    if (word && !cueWords(word).split(' ').every((w) => said.has(w))) {
      ctx.addIssue({ code: 'custom', path: ['broll', 'page', ...path, 'word'], message: `"${word}" is not in this point's narration: a page highlight starts on a word you say` });
    }
  };
  for (const [list, key] of [[page?.marks ?? [], 'marks'], [page?.stamps ?? [], 'stamps']]) list.forEach((m, i) => onWord(m.word, [key, i]));
  onWord(page?.type?.word, ['type']);
  onWord(page?.click?.word, ['click']);
  // A motion card's parts come in on words he says too.
  const motion = scene.broll?.kind === 'motion' ? scene.broll.motion : null;
  for (const { word, path } of motionWords(motion)) {
    if (!cueWords(word).split(' ').every((w) => said.has(w))) {
      ctx.addIssue({ code: 'custom', path: ['broll', 'motion', ...path], message: `"${word}" is not in this point's narration: a motion card's part comes in on a word you say` });
    }
  }
});

/** The words of a narration or a delivery cue, without marks or punctuation (for comparing them). */
export function cueWords(text) {
  return String(text).replace(/(^|\s)\/\/?(?=\s|$)/g, ' ').replace(/\*/g, '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean).join(' ');
}

// Presenter in the top half: none (full-screen visuals), your photo (+ your recorded voice),
// your camera recording, or an AI avatar clip made from your photo (always labelled as AI).
export const PRESENTER_MODES = ['none', 'photo', 'camera', 'avatar', 'animated'];
// Colour profiles for a camera clip in the studio; "clear" measures and removes lens haze.
export const STUDIO_GRADE_NAMES = ['neutral', 'crisp', 'warm', 'clear'];
// His camera clip in his own room: the light polish he approved on review 104 (src/media/look.js), the same with his
// room softly out of focus behind him (src/media/depth.js), or as recorded.
export const LOOK_NAMES = ['polish', 'depth', 'original'];
/** How each look is named to him (version notes, toasts). */
export const LOOK_LABELS = Object.freeze({ polish: 'light polish', depth: 'light polish + depth', original: 'as recorded' });
export const presenterSchema = z.object({
  mode: z.enum(PRESENTER_MODES),
  assetId: z.string().max(60).nullable().default(null),
  // Where your face centre is in the photo/clip (0 = top, 1 = bottom); the crop keeps it in view.
  focusY: z.number().min(0).max(1).default(0.4),
  // Camera/avatar clips only: "face" = your face full frame with floating visual cards (the
  // format behind the biggest creator reels); "split" = presenter on top, visuals below.
  // Omitted = the default in Setup → Presenter.
  layout: z.enum(['face', 'split']).optional(),
  // A point on half the screen: "faceTop" = you on top, its clip below; "clipTop" = the clip on top (in the clear
  // band under the platform's top icons), you below. Omitted = the default in Setup → Presenter.
  splitOrder: z.enum(['faceTop', 'clipTop']).optional(),
  // Camera clips: the room as recorded, or you cut out and placed in a designed studio.
  background: z.enum(['original', 'studio']).optional(),
  studioGrade: z.enum(STUDIO_GRADE_NAMES).optional(),
  // Camera clips in his own room: "polish" = review 104's light polish, "depth" = the same with the room softly out of
  // focus behind him, "original" = as recorded. Omitted = as
  // recorded (a video made before the look keeps its picture); a new camera presenter takes Setup's default.
  look: z.enum(LOOK_NAMES).optional(),
  // The studio: a photo of a real-looking studio (a 'studio_backdrop' asset); omitted = the designed one.
  backdrop: z.object({ assetId: z.string().max(60) }).optional(),
});
export const PRESENTER_LAYOUTS = ['face', 'split'];
export const SPLIT_ORDERS = ['faceTop', 'clipTop'];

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

// A news script's fact pack as a version keeps it: the confirmed facts (each with the quotes that back it), how many
// were one-source only, the numbers in dispute and the links that were refused.
const factPackSchema = z.object({
  checkedAt: z.string().max(40),
  independentSources: z.number().int().min(0).max(50),
  facts: z.array(z.object({
    id: text(12), quote: text(1200), url: z.string().max(2000), source: text(200), date: z.string().max(40).nullable(), card: text(240),
    sources: z.number().int().min(1).max(50), usable: z.literal(true), disputed: z.boolean(), disputedValues: z.array(z.string().max(40)).max(20),
    sayInstead: z.string().max(300).nullable(), alsoIn: z.array(z.object({ source: text(200), quote: text(1200) })).max(12),
  })).max(60),
  singleSource: z.number().int().min(0),
  rejected: z.number().int().min(0),
  doNotUse: z.array(z.object({ url: z.string().max(2000), reason: z.string().max(400) })).max(30),
  numberDisagreements: z.array(z.object({ context: z.string().max(200), values: z.array(z.string().max(40)).max(20), useInstead: z.string().max(400) })).max(20),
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
    // template: the hook template the writer used (src/scripting/hooks.js), kept to compare results per template.
    // offerId + answerRef: the offer and the line that answers it, once he chose it (src/content/hook-answer.js).
    .array(z.object({ text: text(120), angle: z.enum(['question', 'outcome', 'myth', 'contrast', 'news', 'mistake']), rationale: text(200), template: z.string().regex(/^[a-z-]{2,30}$/).optional(), offerId: hookChoiceSchema.shape.offerId.optional(), answerRef: answerRefSchema.nullable().optional(), angleDropped: z.literal(true).optional() }))
    .length(3),
  recommendedHook: z.number().int().min(0).max(2),
  // His pick, recorded when he chooses a hook: offer, text, answer link, revision, format (src/content/hook-answer.js).
  hookChoice: hookChoiceSchema.nullable().optional(),
  hookRationale: text(300),
  scenes: z.array(sceneSchema).min(1).max(10),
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
    // Who made the other files in the picture that ask for a credit (e.g. "A. Maker (CC BY 4.0)"); absent when no file asked for one.
    fileCredit: z.string().max(MAX_FILE_CREDIT).nullable().optional(),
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
      hashtags: z.array(z.string().regex(/^#[\p{L}\p{N}_][\p{L}\p{M}\p{N}_]{0,59}$/u)).max(30), // \p{M}: Hindi vowel marks
      // Instagram "AI info" label (is_ai_generated on the media container).
      isAiGenerated: z.boolean().default(false),
    }),
  }),
  presenter: presenterSchema.optional(),
  storyboard: storyboardSchema.optional(),
  // Which body scene opens the video in the first 1–3 seconds (cold open): the clip half shows while
  // the hook is spoken. null = explicitly off; undefined = auto (use the suggestion); { sceneId } = chosen.
  coldOpen: z.union([z.object({ sceneId: text(40) }), z.null()]).optional(),
  takePlan: takePlanSchema.optional(),
  timeSensitive: z.boolean(),
  // A monthly recap covers the whole month, so its sources may be up to RECAP_MAX_DAYS old.
  recap: z.boolean().optional(),
  experiment: z.object({ id: z.string().max(60), variable: z.string().max(60), variant: z.string().max(80) }).nullable(),
  generation: z.object({
    method: z.enum(['ai', 'template', 'sample', 'manual']),
    provider: z.string().max(40),
    model: z.string().max(60).nullable(),
    at: z.string().max(40),
    // A recording added as files (src/web/api-recordings.js): its first edit reads every take, whatever the setting says.
    firstEdit: z.literal('all').optional(),
  }),
  // Per-video card style override: 'auto' defers to Setup's topic-based map, else the explicit choice.
  cardStyle: z.enum(['auto', 'blue', 'pink', 'neo']).optional(),
  editNotes: z.array(z.object({code:z.enum(['split_sentence','reused_visual','split_source']),sceneId:text(12),message:text(300)}).strict()).max(50).optional(),
  // Per-project controls used by the editor. Settings outside this allowlist never enter a draft.
  editSettings: z.object({
    captions: z.object({
      style: z.enum(['chunk', 'kinetic']).optional(),
      fontSize: z.number().int().min(24).max(100).optional(),
      maxWordsPerChunk: z.number().int().min(1).max(12).optional(),
      maxLines: z.number().int().min(1).max(3).optional(),
      highlightStyle: z.enum(['colour', 'underline', 'highlighter', 'box', 'none', 'paper', 'slide', 'pop']).optional(),
      kinetic: z.object({ variant: z.enum(['word', 'phrase']) }).strict().optional(),
      position: z.object({x:z.number().min(0).max(1),y:z.number().min(0).max(1),scale:z.number().min(0.5).max(1.5)}).strict().optional(),
      cues: z.array(captionCue).max(2000).optional(),
      lines: z.array(captionLineSchema).min(1).max(200).optional(),
    }).strict().optional(),
    music: z.object({ enabled: z.boolean().optional(), assetId: z.string().max(60).nullable().optional(), volumeDb: z.number().min(-60).max(0).optional(), fadeIn: z.number().min(0).max(10).optional(), fadeOut: z.number().min(0).max(10).optional(), mute: z.boolean().optional() }).strict().optional(),
    sfx: z.object({ enabled: z.boolean().optional(), volumeDb: z.number().min(-60).max(0).optional(), fadeIn: z.number().min(0).max(10).optional(), fadeOut: z.number().min(0).max(10).optional(), mute: z.boolean().optional() }).strict().optional(),
    // Editor 3b: his voice / music / effects levels in dB on top of each track as made (0 = as made, never stored; mix-range.js).
    mix: z.object({ levelVoice: z.literal(true).optional(), voiceDb: mixLevel(MIX_RANGE.voice), musicDb: mixLevel(MIX_RANGE.music), sfxDb: mixLevel(MIX_RANGE.sfx) }).strict().optional(),
    transforms:z.array(z.object({sceneId:text(12),x:z.number().min(0).max(1),y:z.number().min(0).max(1),scale:z.number().min(0.5).max(1.5),opacity:z.number().min(0.2).max(1),keyframes:z.array(z.object({at:z.number().min(0).max(3600),x:z.number().min(0).max(1),y:z.number().min(0).max(1),scale:z.number().min(0.5).max(1.5),opacity:z.number().min(0.2).max(1),easing:z.enum(['linear','ease-in','ease-out','ease-in-out'])}).strict()).max(30)}).strict()).max(10).optional(),
    // Slice 4 (M2): per-cue time and text edits. Each entry overrides one dynamically-computed cue
    // by its zero-based index. Times are milliseconds so the UI avoids float rounding. Raw newlines
    // are forbidden: they break the ASS event line format.
    captionOverride: z.array(z.object({
      cueIndex: z.number().int().min(0).max(1999),
      startMs: z.number().int().min(0).max(36000000),
      endMs: z.number().int().min(1).max(36000000),
      text: text(400).refine(t => !/[\r\n]/.test(t), 'Caption override text cannot contain line breaks'),
      // Anchor fields (stored by the editor at command time; absent on overrides saved before this feature).
      // applyCaptionOverride uses these for resilient matching after cue regeneration (script/voice change).
      anchorText: z.string().max(80).optional(),
      anchorStartMs: z.number().int().min(0).max(36000000).optional(),
    }).strict().refine(o => o.endMs > o.startMs, 'A caption override must end after it starts')).max(2000).optional(),
    // P1C: cards over a run of his words (src/content/edit-inserts.js), sorted by start; `by` is made by the server.
    inserts: z.array(insertSchema).min(1).max(20).optional(),
    // Effects on his footage over runs of his words; absent when there is none, so an older video keeps its fingerprint.
    effects: z.array(footageEffectSchema).min(1).max(MAX_EFFECTS).optional(),
  }).strict().optional(),
  // Per-video voice engine: overrides Setup's voice. engine selects the synthesiser; the ElevenLabs
  // fields override Setup's voice ID and model for this video only. (Contract 1, Wave H.)
  voice: z.object({
    engine: z.enum(['elevenlabs', 'indicf5', 'kokoro', 'sapi', 'piper', 'openai', 'voxcpm2', 'zonos']),
    narrationAssetId: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/).optional(),
    elevenlabsVoiceId: z.string().max(60).optional(),
    elevenlabsModel: z.string().max(60).optional(),
    // Slice 5 (29 Oct 2026): editor voice.pick commands store manual seed choices here until
    // Apply + voice.candidates.join resolves them into a narrationAssetId.  Cleared by the job.
    pickedSeeds: z.array(z.object({ unitId: z.string().min(1).max(60), seed: z.number().int().min(0).max(2147483647) }).strict()).max(120).optional(),
  }).optional(),
  // "Poori AI video" run record: written once when startFullAi is called (Wave H3). Presence means
  // this version was started with the full-AI flow; the fields drive fullAiNext and the UI steps.
  fullAi: z.object({
    voiceEngine: z.enum(['elevenlabs', 'indicf5', 'kokoro', 'voxcpm2', 'zonos']),
    aiClipsEngine: z.enum(['ltx', 'h3', 'h3fast', 'wan']).nullable(),
    startedAt: z.string().max(40),
  }).optional(),
  // News radar (25 Oct 2026): the fact pack a news script was written from (src/research/fact-pack.js, kept compact by
  // src/scripting/fact-script.js), what the script check found then, and the source card (name + date) of each claim.
  factPack: factPackSchema.optional(),
  factCheck: z.object({ ok: z.boolean(), problems: z.array(z.string().max(400)).max(40) }).optional(),
  sourceCards: z.array(z.object({
    sceneId: text(40), claimId: text(12), factId: text(12), source: text(200), date: z.string().max(40).nullable(), label: text(240), url: z.string().max(2000),
  })).max(40).optional(),
});

/** Where a video not made from his recording is too short or too long (the schema itself holds the recording limits). */
function outOfLimits({ scenes, takePlan }) {
  const few = scenes.length < MIN_POINTS ? [{ path: 'scenes', message: `Too small: expected array to have >=${MIN_POINTS} items` }] : [];
  const texts = scenes.flatMap((s, i) => [['narration', s.narration, POINT_LIMITS.narration], ['delivery.cue', s.delivery?.cue, POINT_LIMITS.cue]]
    .filter(([, value, max]) => (value?.length ?? 0) > max)
    .map(([key, , max]) => ({ path: `scenes.${i}.${key}`, message: `Too big: expected string to have <=${max} characters` })));
  const lists = [['lines', POINT_LIMITS.lines], ['lineChoices', POINT_LIMITS.lines], ['pieces', POINT_LIMITS.pieces]]
    .filter(([key, max]) => (takePlan?.[key]?.length ?? 0) > max)
    .map(([key, max]) => ({ path: `takePlan.${key}`, message: `Too big: expected array to have <=${max} items` }));
  return [...few, ...texts, ...lists];
}

export function validatePackage(pkg) {
  const parsed = packageSchema.safeParse(pkg);
  if (!parsed.success) {
    return { ok: false, issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) };
  }
  const p = parsed.data;
  const issues = isRecordingOrigin(p) ? [] : outOfLimits(p);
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
  // An anchored cue's start and end are its last known time, not a timeline (the projection puts it on its words): only plain cues are ordered.
  const cues = (p.editSettings?.captions?.cues ?? []).filter(c => !c.anchor);
  if (cues.some((cue, i) => i && cue.start < cues[i - 1].end)) issues.push({path:'editSettings.captions.cues',message:'caption cues must be ordered without overlap'});
  for (const [key,idKey] of [['takeExcludes','takeId'],['lineChoices','lineId'],['wordCuts','takeId']]) {
    const ids = (p.takePlan?.[key] ?? []).map(x => x[idKey]);
    if (new Set(ids).size !== ids.length) issues.push({path:`takePlan.${key}`,message:`duplicate ${idKey}`});
  }
  const speedRanges = [...(p.takePlan?.speedRanges ?? [])].sort((a, b) => a.takeId.localeCompare(b.takeId) || a.firstWord - b.firstWord);
  if (speedRanges.some((r, i) => i && r.takeId === speedRanges[i - 1].takeId && r.firstWord <= speedRanges[i - 1].lastWord)) issues.push({path:'takePlan.speedRanges',message:'speed ranges of one take must not overlap'});
  if (speedRanges.reduce((n, r) => n + r.lastWord - r.firstWord + 1, 0) > MAX_SPEED_WORDS) issues.push({path:'takePlan.speedRanges',message:`speed ranges may cover at most ${MAX_SPEED_WORDS} words in all`});
  const knownLines = new Set((p.takePlan?.lines ?? []).map(l => l.id));
  if ((p.takePlan?.lineChoices ?? []).some(c => !knownLines.has(c.lineId))) issues.push({path:'takePlan.lineChoices',message:'a line choice must belong to the current take plan'});
  const effects = p.editSettings?.effects ?? [];
  if (new Set(effects.map((e) => e.id)).size !== effects.length) issues.push({path:'editSettings.effects',message:'each effect needs its own id'});
  const transforms=p.editSettings?.transforms ?? [];
  if (new Set(transforms.map(t=>t.sceneId)).size !== transforms.length) issues.push({path:'editSettings.transforms',message:'duplicate scene transform'});
  for (const transform of transforms) {
    if (p.scenes.find(s=>s.id===transform.sceneId)?.broll?.kind !== 'motion') issues.push({path:'editSettings.transforms',message:'only a motion card body may be transformed'});
    if (transform.keyframes.some((k,i)=>i && k.at <= transform.keyframes[i-1].at)) issues.push({path:'editSettings.transforms',message:'keyframes must have unique, increasing scene-local times'});
  }
  return issues.length ? { ok: false, issues } : { ok: true, value: p };
}

// Footage effects are not in the render key while nothing draws them; the render adds its own key when it does.
function drawnSettings(settings) {
  if (!settings?.effects) return settings;
  const { effects: _notDrawn, ...rest } = settings;
  return Object.keys(rest).length ? rest : undefined;
}

/** Fields that change pixels or audio. Edits elsewhere (titles, captions) can reuse a render. */
export function renderFingerprintInput(pkg, renderSettings) {
  const editSettings = drawnSettings(pkg.editSettings);
  return {
    language: pkg.language,
    // Presenter and clip choices only enter the fingerprint when used, so existing full-screen
    // renders stay reusable.
    // Pop-ups come from `beats`, else from the stressed words of the delivery cue; layout per point.
    scenes: pkg.scenes.map((s) => ({ id: s.id, narration: s.narration, visual: s.visual, ...(s.broll ? { broll: s.broll } : {}), ...(s.beats ? { beats: s.beats } : {}), ...(s.layout ? { layout: s.layout } : {}), ...(s.shot === 'cutaway' ? { shot:s.shot } : {}), ...(s.delivery?.cue ? { cue: s.delivery.cue } : {}) })),
    ...(pkg.presenter && pkg.presenter.mode !== 'none' ? { presenter: pkg.presenter } : {}),
    // A new cold-open choice changes the rendered pixels.
    ...(pkg.coldOpen !== undefined ? { coldOpen: pkg.coldOpen } : {}),
    cover: pkg.cover,
    disclosures: { illustrativeVisuals: pkg.disclosures.illustrativeVisuals, aiGeneratedVisuals: pkg.disclosures.aiGeneratedVisuals },
    sourcesShown: pkg.sources.map((s) => s.publisher),
    // Per-video voice engine changes the audio entirely: different engine = different render.
    ...(pkg.voice ? { voice: { engine: pkg.voice.engine, ...(pkg.voice.narrationAssetId ? {narrationAssetId:pkg.voice.narrationAssetId} : {}), ...(pkg.voice.elevenlabsVoiceId ? { elevenlabsVoiceId: pkg.voice.elevenlabsVoiceId } : {}), ...(pkg.voice.elevenlabsModel ? { elevenlabsModel: pkg.voice.elevenlabsModel } : {}) } } : {}),
    ...(editSettings ? { editSettings } : {}),
    renderSettings,
  };
}
