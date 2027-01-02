// The laptop reconstructs its inputs from its own bundled scripts. No paths,
// URLs, commands, free text or provider names cross this boundary.
import { z } from 'zod';
import { createHash } from 'node:crypto';
import { packageSchema } from '../content/package-schema.js';
import { readJsonConfig } from '../config.js';

const edit = packageSchema.shape.editSettings.unwrap().shape;
export function bundledSamples() {
  return readJsonConfig('idea-bank.json').ideas.slice(0,3);
}
export function sampleFingerprint(idea) {
  return createHash('sha256').update(JSON.stringify(idea)).digest('hex');
}
export const previewSpec = z.object({
  lease: z.string().uuid(), sample: z.number().int().min(0).max(2),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  hook: z.number().int().min(0).max(9),
  style: z.enum(['auto','neo','blue','pink']).optional(),
  captions: edit.captions.unwrap().omit({ cues:true, lines:true }).strict().optional(),
  mix: edit.mix, sfx: edit.sfx,
}).strict();
