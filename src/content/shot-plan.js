// A scene is a story point; shots are separately editable visible intervals on the narration's clock.
// This compiler never stretches narration, loops missing pictures or turns generated imagery into proof.
import { z } from 'zod';
import { invalid } from '../core/errors.js';
import { canonicalJson, sha256 } from '../core/util.js';

const id = z.string().regex(/^[a-zA-Z0-9_:-]{1,100}$/);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const fpsSchema = z.object({ num: z.number().int().min(1).max(120000), den: z.number().int().min(1).max(10000) }).strict();
const wordSchema = z.object({ id, sceneId: id, text: z.string().min(1).max(100), start: z.number().min(0), end: z.number().positive() }).strict();
const narrationSchema = z.object({ assetId: id, sha256: hash, durationSeconds: z.number().positive().max(3600), words: z.array(wordSchema).min(1).max(12000) }).strict();
const candidateSchema = z.object({
  id, assetId: id, sha256: hash, origin: z.enum(['real', 'generated', 'motion']),
  durationSeconds: z.number().positive().max(3600), fps: fpsSchema,
  nativeDurationSeconds: z.number().positive().max(3600).optional(),
  provider: z.string().max(80).optional(), model: z.string().max(80).optional(),
  status: z.enum(['needs-review', 'rejected', 'accepted']).default('needs-review'),
  label: z.string().max(100).optional(),
}).strict();
const shotSchema = z.object({
  id, revision: z.number().int().positive().default(1), sceneId: id,
  sceneRole: z.enum(['hook', 'context', 'demo', 'explanation', 'takeaway', 'cta']),
  purpose: z.string().trim().min(1).max(300), kind: z.enum(['proof', 'illustration', 'motion', 'presenter', 'demo']),
  required: z.boolean().default(true),
  anchor: z.object({ firstWordId: id, lastWordId: id, narrationHash: hash }).strict(),
  timeline: z.object({ start: z.number().min(0), end: z.number().positive() }).strict().optional(),
  layout: z.enum(['face', 'split', 'full']).default('full'), aspectRatio: z.enum(['16:9', '9:16']).default('16:9'),
  brief: z.string().max(4000).default(''), continuityGroup: id.optional(),
  candidateId: id.nullable().default(null), candidates: z.array(candidateSchema).max(30).default([]),
  sourceIn: z.number().min(0).default(0), sourceOut: z.number().positive().optional(),
  state: z.enum(['ready', 'retime-needed', 'replace-needed']).default('ready'),
}).strict();
const schema = z.object({ version: z.literal(1), fps: fpsSchema, narration: narrationSchema, shots: z.array(shotSchema).min(1).max(200) }).strict();
const rounded = (x) => Math.round(x * 1e9) / 1e9;

export function validateShotPlan(value) {
  const p = schema.safeParse(value);
  if (!p.success) throw invalid('The shot plan is invalid', p.error.issues.map(({ path, message }) => ({ path, message })));
  const plan = p.data;
  const { words, durationSeconds } = plan.narration;
  if (new Set(words.map((w) => w.id)).size !== words.length || new Set(plan.shots.map((s) => s.id)).size !== plan.shots.length) throw invalid('Shot and narration word IDs must be unique');
  if (words.some((w, i) => w.end <= w.start || w.end > durationSeconds + 0.001 || (i && w.start < words[i - 1].start))) throw invalid('Narration words must follow their real source clock');
  if (plan.fps.num / plan.fps.den < 1 || plan.fps.num / plan.fps.den > 120) throw invalid('Choose a supported rational output frame rate');
  for (const s of plan.shots) {
    if (new Set(s.candidates.map((c) => c.id)).size !== s.candidates.length) throw invalid('Candidate IDs must be unique within a shot');
    if (s.timeline && (s.timeline.end <= s.timeline.start || s.timeline.end > durationSeconds + 0.001)) throw invalid('A shot must have a positive interval inside the narration');
  }
  return plan;
}

export function compileShotPlan(value) {
  const plan = validateShotPlan(value);
  const rate = plan.fps.num / plan.fps.den;
  // Preserve the narration's final decay: the last video frame covers its entire source duration.
  const frame = (seconds) => Math.abs(seconds - plan.narration.durationSeconds) < 1e-9 ? Math.ceil(seconds * rate) : Math.round(seconds * rate);
  const words = new Map(plan.narration.words.map((w, index) => [w.id, { ...w, index }]));
  const issues = [];
  const clips = [];
  for (const s of plan.shots) {
    const first = words.get(s.anchor.firstWordId);
    const last = words.get(s.anchor.lastWordId);
    const fail = (code, message) => issues.push({ shotId: s.id, code, message, required: s.required });
    if (!first || !last || first.index > last.index || first.sceneId !== s.sceneId || last.sceneId !== s.sceneId || s.anchor.narrationHash !== plan.narration.sha256) {
      fail('unresolved_anchor', 'Re-resolve this shot against the actual narration words'); continue;
    }
    if (s.state !== 'ready') { fail(s.state, 'This shot needs a timing or visual decision'); continue; }
    const start = s.timeline?.start ?? first.start;
    const end = s.timeline?.end ?? last.end;
    const fromFrame = frame(start); const toFrame = frame(end);
    if (end <= start || toFrame <= fromFrame) { fail('empty_interval', 'The shot has no visible interval'); continue; }
    // Explicit trims/handles may include natural pauses, but cannot anchor unrelated narration.
    if (start > first.end || end < last.start) { fail('anchor_outside_shot', 'The shot no longer covers its anchored phrase'); continue; }
    const c = s.candidates.find((x) => x.id === s.candidateId);
    if (!c || c.status === 'rejected') { fail('missing_visual', 'Choose a usable candidate or a real asset for this shot'); continue; }
    if (c.origin !== 'real' && (s.kind === 'proof' || s.kind === 'demo' || s.sceneRole === 'demo')) { fail('generated_proof', 'A real demonstration or proof needs its real screen/source'); continue; }
    if (c.origin === 'generated' && (s.sceneRole === 'hook' || fromFrame === 0)) { fail('generated_opener', 'The opening uses the presenter or a real asset'); continue; }
    if (c.origin === 'generated' && c.provider === 'google-cloud' && ![4, 6, 8].includes(c.nativeDurationSeconds)) { fail('invalid_native_duration', 'Veo generation has a native 4, 6 or 8-second duration'); continue; }
    if (c.origin === 'generated' && (!c.label || !/AI-generated/i.test(c.label))) { fail('missing_ai_label', 'Generated illustrations need their visible AI label and provenance'); continue; }
    const availableEnd = s.sourceOut ?? c.durationSeconds;
    const targetSeconds = end - start;
    if (availableEnd > c.durationSeconds + 0.001 || availableEnd <= s.sourceIn || availableEnd - s.sourceIn + 0.001 < targetSeconds) {
      fail('insufficient_coverage', 'Choose a longer source or another shot; a missing interval is never filled by looping'); continue;
    }
    clips.push({ shotId: s.id, revision: s.revision, sceneId: s.sceneId, candidateId: c.id, assetId: c.assetId,
      sha256: c.sha256, fromFrame, toFrame, startSeconds: start, endSeconds: end, layout: s.layout,
      fit: 'contain', aspectRatio: s.aspectRatio, generatedAudioMuted: c.origin === 'generated',
      label: c.origin === 'generated' ? c.label : null, needsCreatorReview: c.status !== 'accepted',
      sourceMap: { sourceInSeconds: s.sourceIn, sourceOutSeconds: rounded(s.sourceIn + targetSeconds), sourceFps: c.fps,
        timelineFromFrame: fromFrame, timelineToFrame: toFrame, outputFps: plan.fps },
    });
  }
  clips.sort((a, b) => a.fromFrame - b.fromFrame || a.toFrame - b.toFrame);
  let coveredUntil = 0;
  for (const c of clips) {
    if (c.fromFrame > coveredUntil) issues.push({ code: 'coverage_gap', fromFrame: coveredUntil, toFrame: c.fromFrame, message: 'A visible interval is missing; choose an explicit source', required: true });
    if (c.fromFrame < coveredUntil) issues.push({ shotId: c.shotId, code: 'coverage_overlap', message: 'Overlapping visible shots need an explicit layout/transition decision', required: true });
    coveredUntil = Math.max(coveredUntil, c.toFrame);
  }
  const totalFrames = frame(plan.narration.durationSeconds);
  if (coveredUntil < totalFrames) issues.push({ code: 'coverage_gap', fromFrame: coveredUntil, toFrame: totalFrames, message: 'The last visible interval is missing', required: true });
  const narration = { assetId: plan.narration.assetId, sha256: plan.narration.sha256,
    sourceInSeconds: 0, sourceOutSeconds: plan.narration.durationSeconds, fromFrame: 0, toFrame: totalFrames, playbackRate: 1 };
  return { version: 1, complete: !issues.some((i) => i.required), issues, fps: plan.fps, totalFrames,
    clips, narration, fingerprint: sha256(canonicalJson({ fps: plan.fps, clips, narration })) };
}

export function requireCompleteShotPlan(value) {
  const compiled = compileShotPlan(value);
  if (!compiled.complete) throw invalid('Required visuals are incomplete; assembly has not started', compiled.issues);
  return compiled;
}

/** Replace one selection. No other shot, source audio or provider attempt is regenerated. */
export function replaceShotCandidate(value, shotId, candidateId, { sourceIn = 0, sourceOut } = {}) {
  const plan = validateShotPlan(value);
  const s = plan.shots.find((x) => x.id === shotId);
  if (!s || !s.candidates.some((c) => c.id === candidateId && c.status !== 'rejected')) throw invalid('Choose an available candidate of this shot');
  s.candidateId = candidateId; s.sourceIn = sourceIn;
  if (sourceOut === undefined) delete s.sourceOut; else s.sourceOut = sourceOut;
  s.revision += 1;
  return validateShotPlan(plan);
}

/** Keep media. Flag only spans whose heard words/clock changed, or whose anchors disappeared. */
export function retimeShotPlan(value, narration) {
  const plan = validateShotPlan(value);
  const next = narrationSchema.parse(narration);
  const old = new Map(plan.narration.words.map((w) => [w.id, w]));
  const newWords = new Map(next.words.map((w) => [w.id, w]));
  const oldArray = plan.narration.words;
  for (const s of plan.shots) {
    const first = oldArray.findIndex((w) => w.id === s.anchor.firstWordId);
    const last = oldArray.findIndex((w) => w.id === s.anchor.lastWordId);
    const newFirst = next.words.findIndex((w) => w.id === s.anchor.firstWordId);
    const newLast = next.words.findIndex((w) => w.id === s.anchor.lastWordId);
    const span = (list, from, to) => list.slice(from, to + 1).map(({ id: wordId, sceneId, text, start, end }) => ({ id: wordId, sceneId, text, start, end }));
    const affected = first < 0 || last < first || newFirst < 0 || newLast < newFirst
      || canonicalJson(span(oldArray, first, last)) !== canonicalJson(span(next.words, newFirst, newLast))
      || (s.timeline?.end === plan.narration.durationSeconds && next.durationSeconds !== plan.narration.durationSeconds);
    s.anchor.narrationHash = next.sha256;
    if (affected || !old.has(s.anchor.firstWordId) || !newWords.has(s.anchor.lastWordId)) { s.state = 'retime-needed'; s.revision += 1; }
  }
  plan.narration = next;
  return validateShotPlan(plan);
}

/** Suggestions only: generation is always a separately authorized native request per entry. */
export function suggestNativeDurations(seconds, { realTailSeconds = 0 } = {}) {
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 120 || !Number.isFinite(realTailSeconds) || realTailSeconds < 0 || realTailSeconds >= seconds) throw invalid('Choose a positive bounded section and an explicit real-asset tail');
  let left = seconds - realTailSeconds;
  const out = [];
  while (left > 0) {
    // Avoid 8+2 for an all-generated 10s section; 6+4 are both real native durations.
    const native = left > 8 ? (left <= 10 ? 6 : 8) : left > 6 ? 8 : left > 4 ? 6 : 4;
    const used = Math.min(left, native);
    out.push({ kind: 'generated', nativeSeconds: native, targetSeconds: used, trimSeconds: rounded(native - used) });
    left = rounded(left - used);
  }
  if (realTailSeconds) out.push({ kind: 'real', targetSeconds: realTailSeconds });
  return out;
}

export const shotPlanFingerprint = (value) => sha256(canonicalJson(validateShotPlan(value)));
