// R5 P3a (plan 3, "Schema"): the strict shape of what the model may answer. Ten of the editor's command kinds, written
// with the short aliases and without any field that names a file, a time the model could invent or a confirmation. Every
// field is the editor's own schema object (so the ranges are the editor's, never copies); real ids and the caption times
// are filled in later by validate.js, and the result goes through the editor's own `parseEditorCommand` again.
import { z } from 'zod';
import { editorCommandSchema } from '../edit-project.js';
import { MAX_ITEMS, REASON_MAX, REPLY_MAX } from './policy.js';
import { unsafeKind } from './text.js';

/** The kinds a suggestion may use. Everything else the editor can do (files, clips, voice, styles, whole-setting presets) is not offered. */
export const AI_KINDS = Object.freeze(['line.decision', 'take.exclude', 'trim.atWord', 'caption.override', 'scene.layout', 'pace.set', 'pauses.set', 'music.set', 'sfx.set', 'point.move']);

const realShape = (kind) => editorCommandSchema.options.find((o) => o.shape.type.value === kind).shape;
const atLeastOne = (o) => Object.keys(o).length > 1;

/** One strict form: the editor's own field schemas for `keys`; those in `required` made required (the editor has them optional). */
function form(kind, keys, required = []) {
  const shape = realShape(kind);
  const fields = keys.map((key) => [key, required.includes(key) ? shape[key].unwrap() : shape[key]]);
  return z.object({ type: z.literal(kind), ...Object.fromEntries(fields) }).strict();
}

export const aiCommandSchema = z.discriminatedUnion('type', [
  form('line.decision', ['lineId', 'decision']),
  form('take.exclude', ['takeId', 'firstWord', 'lastWord'], ['firstWord', 'lastWord']), // word numbers only, never typed ranges
  form('trim.atWord', ['sceneIndex', 'wordIndex', 'side']), // never confirmDropLine: a whole line is never dropped by a suggestion
  form('caption.override', ['cueIndex', 'text']), // the cue's own times are used
  form('scene.layout', ['sceneId', 'layout']),
  form('pace.set', ['speed']),
  form('pauses.set', ['face', 'broll']).refine(atLeastOne, 'Name a control to change'),
  form('music.set', ['volumeDb'], ['volumeDb']), // the level only: never the track, never on/off
  form('sfx.set', ['enabled', 'volumeDb']).refine(atLeastOne, 'Name a control to change'),
  form('point.move', ['sceneId', 'toIndex']),
]);

const plainReason = z.string().trim().min(1).max(REASON_MAX).refine((t) => unsafeKind(t) === null, 'The reason must be plain text: no markup, link, address or file path');

export const proposalItemSchema = z.object({ cmd: aiCommandSchema, why: plainReason }).strict();

export const proposalSchema = z.object({ items: z.array(proposalItemSchema).max(MAX_ITEMS), reply: z.string().max(REPLY_MAX) }).strict();
