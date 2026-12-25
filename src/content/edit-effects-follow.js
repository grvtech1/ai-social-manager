// Effects stay on their words by the captions' own rules (caption-follow.js): for one rule the effects are shown to it as
// captions, and every new mark gets the effect's own sentence. Like those rules, these edit the draft copy `pkg`.
import { PICK_AGAIN } from '../footage-fx/rules.js';
import { followDuplicate, followLineTake, followRemoved, settleCues, spanState } from './caption-follow.js';
import { effectsOf, nextEffectId } from './edit-effects.js';
import { MAX_EFFECTS } from './package-schema.js';
import { fitsWords, insideLine } from './edit-words.js';
import { invalid } from '../core/errors.js';

const SOME_CUT = 'Some of its words were cut. Check it.';
const ACROSS_SPLIT = 'This effect runs across the split. Check where it should be.';
const OTHER_TAKE = 'Some of its words now come from another take. Check it.';

// each caption carries its effect's id as its text, so that a copy still says which effect it came from
const asCaptions = (pkg, effects = effectsOf(pkg)) => ({
  scenes: pkg.scenes,
  takePlan: pkg.takePlan,
  editSettings: { captions: { cues: effects.map((e) => ({ id: e.id, text: e.id, anchor: e.anchor })) } },
});

function setEffects(pkg, effects) {
  const { effects: _old, ...others } = pkg.editSettings;
  const next = effects.length ? { ...others, effects } : others;
  if (Object.keys(next).length) pkg.editSettings = next;
  else delete pkg.editSettings;
}

/** The effects as `rule` leaves their captions: `effects` are those shown to it, `sentence(anchor)` what a new mark says. */
function ruled(shown, effects, rule, sentence) {
  rule(shown);
  const byId = new Map(effects.map((e) => [e.id, e]));
  const out = [];
  for (const cue of shown.editSettings.captions?.cues ?? []) {
    const old = byId.get(cue.text);
    const anchor = cue.anchor.why && cue.anchor.why !== old.anchor.why ? { ...cue.anchor, why: sentence(cue.anchor) } : cue.anchor;
    out.push({ ...old, id: cue.id === old.id ? old.id : nextEffectId([...effects, ...out]), anchor });
  }
  return out;
}

function follow(pkg, rule, sentence = () => SOME_CUT) {
  const effects = effectsOf(pkg);
  if (effects.length) setEffects(pkg, ruled(asCaptions(pkg), effects, rule, sentence));
}

export const effectsRemoved = (pkg) => follow(pkg, followRemoved);

export function effectsDuplicated(pkg, originalId, copyId) {
  follow(pkg, (p) => followDuplicate(p, originalId, copyId));
  if (effectsOf(pkg).length > MAX_EFFECTS) throw invalid(`A video holds at most ${MAX_EFFECTS} effects. Take one off before you copy this point.`);
}

/** The parts of a split point that hold words of the anchor: by the sentences they play, else by any sentence of theirs. */
function partsHolding(pkg, anchor, ids) {
  const holds = (id, kept) => (pkg.takePlan?.lines ?? []).some((l) => l.sceneId === id && l.takeId === anchor.takeId
    && (!kept || l.status === 'kept') && Math.min(anchor.to, l.end) - Math.max(anchor.from, l.start) > 0.02);
  const playing = ids.filter((id) => holds(id, true));
  return playing.length ? playing : ids.filter((id) => holds(id, false));
}

/** An effect may run over two sentences, so it is "across the split" only when both parts hold words of it. */
export function effectsSplit(pkg, originalId, leftId, rightId) {
  const effects = effectsOf(pkg);
  if (!effects.some((e) => e.anchor.sceneId === originalId)) return;
  setEffects(pkg, effects.map((effect) => {
    if (effect.anchor.sceneId !== originalId) return effect;
    const parts = partsHolding(pkg, effect.anchor, [leftId, rightId]);
    const across = parts.length > 1 ? { review: true, why: ACROSS_SPLIT } : {};
    return { ...effect, anchor: { ...effect.anchor, sceneId: parts.length === 1 ? parts[0] : leftId, ...across } };
  }));
}

const retaken = (old) => (anchor) => (anchor.takeId === old.takeId && anchor.from >= old.start - 0.001 && anchor.to <= old.end + 0.001 ? PICK_AGAIN : OTHER_TAKE);

export const effectsRetaken = (pkg, old, chosen) => follow(pkg, (p) => followLineTake(p, old, chosen), retaken(old));

const marked = (effect, why) => ({ ...effect, anchor: { ...effect.anchor, review: true, why } });

export function settleEffects(before, pkg) {
  // "pick the words again" means its word numbers are stale: a restore never takes that mark off, only picking the words does
  const stale = new Set(effectsOf(pkg).filter((e) => e.anchor.why === PICK_AGAIN).map((e) => e.id));
  follow(pkg, (p) => settleCues(asCaptions(before), p));
  if (stale.size) setEffects(pkg, effectsOf(pkg).map((e) => (stale.has(e.id) ? marked(e, PICK_AGAIN) : e)));
}

// ---- takes chosen again (word-edits-carry.js) ----

const sameStretch = (a, b) => a.takeId === b.takeId && Math.abs(a.start - b.start) <= 0.001 && Math.abs(a.end - b.end) <= 0.001;

/** One effect after its sentence was planned on another stretch: it moves to the same words there, if they are found. */
function moved(effect, previous, next, wordsByTake) {
  const { anchor } = effect;
  const old = previous.takePlan.lines.find((l) => l.sceneId === anchor.sceneId && l.takeId === anchor.takeId && l.status === 'kept' && insideLine({ start: anchor.from, end: anchor.to }, l));
  const now = old && next.takePlan?.lines?.find((l) => l.id === old.id && l.status === 'kept');
  if (!now || sameStretch(old, now)) return effect;
  const words = wordsByTake[now.takeId] ?? [];
  const firstWord = words.findIndex((w) => insideLine(w, now));
  if (firstWord < 0) return effect;
  const chosen = { takeId: now.takeId, firstWord, words: words.filter((w) => insideLine(w, now)) };
  return ruled(asCaptions(next, [effect]), [effect], (p) => followLineTake(p, old, chosen), () => PICK_AGAIN)[0];
}

/** The effects of `previous` on the newly planned `next`: moved with their sentence, or marked to have their words picked again. */
export function replannedEffects(previous, next, wordsByTake) {
  if (!previous.takePlan?.lines) return effectsOf(previous);
  return effectsOf(previous).map((effect) => {
    const out = moved(effect, previous, next, wordsByTake);
    const then = spanState(previous, effect.anchor);
    if (then === 'gone') return out;
    const { takeId, firstWord, lastWord, from, to } = out.anchor;
    const now = fitsWords(wordsByTake[takeId], firstWord, lastWord, from, to) ? spanState(next, out.anchor) : 'gone';
    if (now === 'gone') return marked(out, PICK_AGAIN);
    // one of its two sentences now plays from elsewhere
    return then === 'whole' && now === 'partial' && !out.anchor.review ? marked(out, OTHER_TAKE) : out;
  });
}
