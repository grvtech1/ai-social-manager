// "Use this hook" (Studio → Hooks). The chosen hook is what the video says first, so choosing another of the three
// rewrites the places that say it: the start of the hook scene's narration (the teleprompter, the voice, the
// captions) and the first line of the Instagram caption. Only text that still begins with the old hook is rewritten:
// an opening line or a caption he wrote himself is never overwritten.
import { conflict, invalid } from '../core/errors.js';
import { ANGLE_OF, hookOffer, makeHookChoice, packageUnits, renewChoice } from './hook-answer.js';

// instagramMeta's clean() (src/scripting/platform.js): the caption's first line is the hook written this way.
const captionLine = (s) => String(s ?? '').replace(/[<>]/g, '').trim();

const hookSceneIndex = (scenes) => {
  const at = scenes.findIndex((s) => s.role === 'hook');
  return at >= 0 ? at : 0;
};

function hookRemainder(narration, text) {
  if (!text || !narration.startsWith(text)) return null;
  const rest = narration.slice(text.length);
  return rest === '' || /^[\s.!?।]/.test(rest) || /[.!?।]$/.test(text) ? rest : null;
}

/** True while the hook scene still opens with the chosen hook (so another hook can take its place). */
export function opensWithChosenHook(pkg) {
  const text = String(pkg.hooks?.[pkg.recommendedHook ?? 0]?.text ?? '');
  const scenes = pkg.scenes ?? [];
  return hookRemainder(String(scenes[hookSceneIndex(scenes)]?.narration ?? ''), text) !== null;
}

/** The package with hook `index` recorded as chosen: its offer id and answer link on that hook only, and the hookChoice. */
function withChoice(pkg, index, { chosenBy, contentRevision }) {
  const hook = pkg.hooks[index];
  const offer = hookOffer(String(hook.text), { units: packageUnits(pkg), angle: ANGLE_OF[hook.angle] ?? 'result' });
  const hooks = pkg.hooks.map(({ offerId: _offer, answerRef: _ref, ...h }, i) => (i === index ? { ...h, offerId: offer.offerId, answerRef: offer.answerRef } : h));
  return { ...pkg, hooks, hookChoice: makeHookChoice(offer, { chosenBy, contentRevision, format: 'video' }) };
}

/**
 * The package with hook `index` chosen: `{ pkg, captionChanged }`, or null when it is the chosen one already (a new
 * version would revoke an approval and cancel scheduled posts for nothing, so the hook in use is never re-recorded here).
 * Pure: returns a new package, never changes `pkg`. With `choice` ({ chosenBy, contentRevision }) the pick is recorded
 * in the package (hookChoice), for a hook a person or the app picked; without it nothing is recorded (a what-if for QC).
 * @throws 422 for an index that is not one of the hooks; 409 when the hook scene no longer starts with the old hook.
 */
export function chooseHook(pkg, index, choice = null) {
  const hooks = pkg.hooks ?? [];
  if (!Number.isInteger(index) || index < 0 || index >= hooks.length) {
    throw invalid(`index ${index} is out of range (this package has ${hooks.length} hook option(s))`);
  }
  const current = pkg.recommendedHook ?? 0;
  if (index === current) return null;
  if (!opensWithChosenHook(pkg)) {
    throw conflict('The opening line no longer starts with the hook it was written from, so it is not changed here',
      'Change the opening line in Script.');
  }
  const oldText = String(hooks[current].text);
  const newText = String(hooks[index].text);
  const scenes = pkg.scenes ?? [];
  const at = hookSceneIndex(scenes);
  const remainder = hookRemainder(String(scenes[at]?.narration ?? ''), oldText);
  const body = remainder.replace(/^[\s.?!।]+/, '');
  const narration = body ? `${/[.?!।]$/.test(newText) ? newText : `${newText}.`} ${body}` : newText;
  const ig = pkg.platforms?.instagram;
  const [first, ...rest] = String(ig?.caption ?? '').split('\n');
  const captionChanged = Boolean(ig?.caption) && first === captionLine(oldText);
  const next = {
    ...pkg,
    recommendedHook: index,
    hookRationale: hooks[index].rationale ?? pkg.hookRationale,
    scenes: scenes.map((s, i) => (i === at ? { ...s, narration } : s)),
    ...(captionChanged ? { platforms: { ...pkg.platforms, instagram: { ...ig, caption: [captionLine(newText), ...rest].join('\n') } } } : {}),
  };
  return { pkg: choice ? withChoice(next, index, choice) : next, captionChanged };
}

// ---- a rewrite keeps his hook (D-A6-2) ----
const ANGLE_BACK = Object.freeze({ result: 'outcome', problem: 'question', contrast: 'contrast' });
const plainText = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();
const offerIdOf = (hook) => hookOffer(String(hook.text), { angle: ANGLE_OF[hook.angle] ?? 'result' }).offerId;

/** The hook entry he chose in the earlier script (its angle and rationale), or one made from the record when it is gone. */
function ownerEntry(prior, choice) {
  const old = (prior.hooks ?? []).find((h) => plainText(h.text) === plainText(choice.text));
  return old ? { ...old } : { text: choice.text, angle: ANGLE_BACK[choice.angle] ?? 'outcome', rationale: 'The hook you chose, kept.' };
}

/** The package whose hook scene opens with its own recommended hook (the first sentence stands in for it when it does not). */
function withOpening(pkg) {
  if (opensWithChosenHook(pkg)) return pkg;
  const scenes = pkg.scenes ?? [];
  const at = hookSceneIndex(scenes);
  const text = String(pkg.hooks[pkg.recommendedHook ?? 0].text);
  const rest = String(scenes[at]?.narration ?? '').replace(/^[^.?!।]*[.?!।]*\s*/u, '');
  const narration = rest ? `${/[.?!।]$/.test(text) ? text : `${text}.`} ${rest}` : text;
  return { ...pkg, scenes: scenes.map((s, i) => (i === at ? { ...s, narration } : s)) };
}

/**
 * A new script (a full rewrite) with the hook he chose in `prior` (the script it replaces): the same hook if the new script
 * offers it, else his entry in place of a sibling. Scene 1 and the record follow it, with the revision he chose on and the
 * payoff flag worked out on the new scenes. Pure. The same object comes back when he never chose (an app pick is not kept).
 */
export function keepOwnerHook(pkg, prior) {
  const choice = prior?.hookChoice;
  if (choice?.chosenBy !== 'owner' || !Array.isArray(pkg?.hooks) || pkg.hooks.length < 2) return pkg;
  const entry = ownerEntry(prior, choice);
  const found = pkg.hooks.findIndex((h) => offerIdOf(h) === choice.offerId || plainText(h.text) === plainText(choice.text));
  const current = pkg.recommendedHook ?? 0;
  const slot = found >= 0 ? found : [prior.recommendedHook, current + 1].filter(Number.isInteger).map((i) => i % pkg.hooks.length).find((i) => i !== current);
  const opened = withOpening(pkg);
  const target = { ...opened, hooks: found >= 0 ? opened.hooks : opened.hooks.map((h, i) => (i === slot ? entry : h)) };
  const mine = { chosenBy: 'owner', contentRevision: choice.contentRevision };
  // the new script may already use his hook: then scene 1 stays as it is and only the record is written
  const chosen = slot === (target.recommendedHook ?? 0) ? withChoice(target, slot, mine) : chooseHook(target, slot, mine).pkg;
  return { ...chosen, hookChoice: renewChoice(choice, chosen.hookChoice) };
}
