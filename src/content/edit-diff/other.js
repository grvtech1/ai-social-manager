// Changes the other modules do not describe: which take a point or line uses, a pinned line take, a visual or b-roll
// swap, a narration edit, the voice. They have no editor command here (the AI may not apply them), so each is a plain
// "other" item: the field name and small before/after values. Points the structure analysis already explains (split
// left halves, merged points) are skipped: their narration, b-roll and take legitimately change with the structure.
import { makeItem, sameValue } from './shared.js';

const CLIP_FIELDS = new Set(['clipStart', 'clipEnd']);
const MAX_TEXT = 80;

/** Scalar fields only, long strings cut, clip in/out left out (layout.js reports those). */
function summary(source) {
  if (!source) return null;
  return Object.fromEntries(Object.entries(source)
    .filter(([key, value]) => !CLIP_FIELDS.has(key) && ['string', 'number', 'boolean'].includes(typeof value))
    .map(([key, value]) => [key, typeof value === 'string' ? value.slice(0, MAX_TEXT) : value]));
}
const withoutClip = (source) => (source ? Object.fromEntries(Object.entries(source).filter(([key]) => !CLIP_FIELDS.has(key))) : null);

const takeOf = (entry) => (entry ? { takeId: entry.takeId ?? null, start: entry.start ?? null, end: entry.end ?? null } : null);

const otherItem = (scene, field, id, before, after, extra = {}) => makeItem({
  id: `other:${field}:${id}`, kind: 'other', field, labelKey: `diff.other.${field}`, sceneId: scene?.id ?? null, before, after,
  at: scene ? { type: 'scene', sceneId: scene.id } : { type: 'whole' }, ...extra,
});

/** Another opening: the sentence the video opened with, and the one it opens with now. Their names moved on with it, so no other line of the two is told apart. */
export function openingItem(before, after) {
  const first = (pkg) => pkg.scenes.flatMap((s) => (pkg.takePlan?.lines ?? []).filter((l) => l.sceneId === s.id && l.status === 'kept'))[0]?.text ?? '';
  return otherItem(after.scenes[0], 'opening', after.scenes[0].id, { text: first(before) }, { text: first(after) });
}

function diffScenes(before, after, skip) {
  const was = new Map(before.scenes.map((s) => [s.id, s]));
  return after.scenes.flatMap((scene) => {
    const old = was.get(scene.id);
    if (!old || skip.has(scene.id)) return [];
    const items = [];
    if (old.narration !== scene.narration) items.push(otherItem(scene, 'narration', scene.id, { text: old.narration }, { text: scene.narration }));
    if (!sameValue(withoutClip(old.visual), withoutClip(scene.visual))) items.push(otherItem(scene, 'visual', scene.id, summary(old.visual), summary(scene.visual)));
    if (!sameValue(withoutClip(old.broll), withoutClip(scene.broll))) items.push(otherItem(scene, 'broll', scene.id, summary(old.broll), summary(scene.broll)));
    return items;
  });
}

/** A line's own take and its pinned choice, for lines in both projects whose status did not change (cut.js reports those). */
function diffLineTakes(before, after, skip) {
  const was = new Map((before.takePlan?.lines ?? []).map((l) => [l.id, l]));
  const pins = (pkg) => new Map((pkg.takePlan?.lineChoices ?? []).map((c) => [c.lineId, takeOf(c)]));
  const [oldPins, newPins] = [pins(before), pins(after)];
  const view = (line, pinned) => ({ ...takeOf(line), pinned: pinned.has(line.id) });
  return (after.takePlan?.lines ?? []).flatMap((line) => {
    const old = was.get(line.id);
    if (!old || old.status !== line.status || skip.has(line.sceneId)) return [];
    const [a, b] = [view(old, oldPins), view(line, newPins)];
    const pinMoved = !sameValue(oldPins.get(line.id), newPins.get(line.id));
    return sameValue(a, b) && !pinMoved ? [] : [otherItem({ id: line.sceneId }, 'line_take', line.id, a, b)];
  });
}

function diffPointTakes(before, after, skip, lineItems) {
  const was = new Map((before.takePlan?.points ?? []).map((p) => [p.sceneId, p]));
  const lined = new Set(lineItems.map((i) => i.sceneId));
  return (after.takePlan?.points ?? []).flatMap((point) => {
    const old = was.get(point.sceneId);
    if (!old || skip.has(point.sceneId) || lined.has(point.sceneId) || sameValue(takeOf(old), takeOf(point))) return [];
    return [otherItem({ id: point.sceneId }, 'take', point.sceneId, takeOf(old), takeOf(point))];
  });
}

const voiceOf = (pkg) => ({ narrationAssetId: pkg.voice?.narrationAssetId ?? null, pickedSeeds: pkg.voice?.pickedSeeds ?? null });

// P1C inserts (editSettings.inserts), one per take and first word: added, changed or removed, on the point whose line holds it.
const insertKey = (i) => `${i.takeId}:${i.fromWord}`;
const insertView = (i) => (i ? { ...summary({ look: i.look, from: i.from, to: i.to, words: `${i.fromWord + 1}-${i.toWord + 1}`, by: i.by, text: i.text }), ...(i.file ? { file: i.file } : {}) } : null);
const sceneOfInsert = (pkg, i) => (pkg.takePlan?.lines ?? []).find((l) => l.status === 'kept' && l.takeId === i.takeId && i.from >= l.start - 0.001 && i.from < l.end)?.sceneId ?? null;

function diffInserts(before, after) {
  const was = new Map((before.editSettings?.inserts ?? []).map((i) => [insertKey(i), i]));
  const now = new Map((after.editSettings?.inserts ?? []).map((i) => [insertKey(i), i]));
  return [...new Set([...was.keys(), ...now.keys()])].flatMap((key) => {
    const [old, next] = [was.get(key), now.get(key)];
    if (sameValue(old, next)) return [];
    const action = !old ? 'add' : !next ? 'remove' : 'change';
    const sceneId = sceneOfInsert(next ? after : before, next ?? old);
    return [otherItem(sceneId ? { id: sceneId } : null, 'insert', key, insertView(old), insertView(next), { labelKey: `diff.insert.${action}`, command: next ? 'insert.set' : 'insert.clear' })];
  });
}

// Footage effects (editSettings.effects), by id: added, changed or removed, on the point its words belong to.
const effectView = (e) => (e ? summary({ ...e.params, effect: e.effect, words: `${e.anchor.firstWord + 1}-${e.anchor.lastWord + 1}`, by: e.by }) : null);
function diffFootageEffects(before, after) {
  const was = new Map((before.editSettings?.effects ?? []).map((e) => [e.id, e]));
  const now = new Map((after.editSettings?.effects ?? []).map((e) => [e.id, e]));
  return [...new Set([...was.keys(), ...now.keys()])].flatMap((id) => {
    const [old, next] = [was.get(id), now.get(id)];
    if (sameValue(old, next)) return [];
    const action = !old ? 'add' : !next ? 'remove' : 'change';
    const sceneId = (next ?? old).anchor.sceneId;
    return [otherItem(sceneId ? { id: sceneId } : null, 'footage_effect', id, effectView(old), effectView(next), { labelKey: `diff.effect.${action}`, command: next ? 'effect.set' : 'effect.clear' })];
  });
}

export function diffOther(before, after, structure) {
  const skip = new Set([...structure.splits.map((s) => s.left.id), ...structure.merges.map((m) => m.keep.id)]);
  const lineItems = diffLineTakes(before, after, skip);
  const voice = sameValue(voiceOf(before), voiceOf(after)) ? [] : [otherItem(null, 'voice', 'voice', voiceOf(before), voiceOf(after))];
  return [...diffScenes(before, after, skip), ...lineItems, ...diffPointTakes(before, after, skip, lineItems), ...voice, ...diffInserts(before, after), ...diffFootageEffects(before, after)];
}
