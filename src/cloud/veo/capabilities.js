// Deliberately bounded pilot capabilities. This is a dated allow-list, not a live access check.
// https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/veo/3-1-generate
import { z } from 'zod';
import { invalid } from '../../core/errors.js';

export const VEO_CAPABILITIES = Object.freeze({
  verifiedAt: '2026-10-27T00:00:00.000Z',
  recheckAfter: '2026-11-17T00:00:00.000Z',
  source: 'https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/veo/3-1-generate',
  models: ['veo-3.1-generate-001', 'veo-3.1-fast-generate-001'],
  regions: ['us-central1'], durations: [4, 6, 8], aspectRatios: ['16:9', '9:16'],
  // 4K has conflicting capability/parameter documentation: fail closed until a live revalidation.
  resolutions: ['720p', '1080p'], fps: { num: 24, den: 1 }, maxSamples: 1,
  referenceDuration: 8, maxReferenceImages: 3, maxReferenceBytes: 20 * 1024 ** 2,
});

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const reference = z.object({
  assetId: id, sha256: hash, role: z.enum(['asset', 'first', 'last']),
  mimeType: z.enum(['image/png', 'image/jpeg']), sizeBytes: z.number().int().min(1).max(VEO_CAPABILITIES.maxReferenceBytes),
}).strict();
const request = z.object({
  contentId: id, shotId: id, shotRevision: z.number().int().min(1), narrationHash: hash,
  contentVersionId: id.optional(),
  project: z.string().regex(/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/),
  region: z.string().min(1).max(40), model: z.string().min(1).max(80),
  prompt: z.string().trim().min(15).max(4000), negativePrompt: z.string().trim().max(1000).optional(),
  durationSeconds: z.number().int(), sampleCount: z.number().int().default(1),
  aspectRatio: z.string().default('16:9'), resolution: z.string().default('720p'),
  generateAudio: z.boolean().default(false), seed: z.number().int().min(0).max(4294967295).optional(),
  references: z.array(reference).max(3).default([]),
}).strict();

export function modelCapabilities(model) {
  if (!VEO_CAPABILITIES.models.includes(model)) return null;
  return structuredClone({ ...VEO_CAPABILITIES, model });
}

/** Validate combinations before asking for credentials or enqueueing consequential work. */
export function validateVeoRequest(value, { now = new Date() } = {}) {
  const parsed = request.safeParse(value);
  if (!parsed.success) throw invalid('The Veo shot request is invalid', parsed.error.issues.map(({ path, message }) => ({ path, message })));
  const r = parsed.data;
  const c = modelCapabilities(r.model);
  if (!c) throw invalid('Choose a supported official Cloud Veo model; retired Gemini preview models are unavailable');
  if (!(new Date(now).getTime() < Date.parse(c.recheckAfter))) throw invalid('Veo capabilities need revalidation before another generation');
  if (!c.regions.includes(r.region)) throw invalid('This region has not been verified for the selected model');
  if (!c.durations.includes(r.durationSeconds)) throw invalid('Veo shots have native durations of 4, 6 or 8 seconds');
  if (!c.aspectRatios.includes(r.aspectRatio) || !c.resolutions.includes(r.resolution)) throw invalid('This Veo aspect ratio or resolution has not been verified');
  if (r.sampleCount !== 1) throw invalid('The bounded Veo pilot makes one candidate per shot');
  const assets = r.references.filter((x) => x.role === 'asset');
  const frames = r.references.filter((x) => x.role !== 'asset');
  if (assets.length && frames.length) throw invalid('Asset references and first/last-frame conditioning cannot be combined in this pilot');
  if (new Set(frames.map((x) => x.role)).size !== frames.length || (frames.some((x) => x.role === 'last') && !frames.some((x) => x.role === 'first'))) throw invalid('A last frame needs one first frame; frame roles cannot repeat');
  if (assets.length && r.durationSeconds !== c.referenceDuration) throw invalid('Asset-reference generation is bounded to a native 8-second shot');
  if (new Set(r.references.map((x) => `${x.assetId}:${x.role}`)).size !== r.references.length) throw invalid('A reference cannot be repeated');
  return r;
}
