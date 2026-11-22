// "Use this hook" (Studio → Hooks). The chosen hook is what the video says first, so choosing another of the three
// rewrites the places that say it: the start of the hook scene's narration (the teleprompter, the voice, the
// captions) and the first line of the Instagram caption. Only text that still begins with the old hook is rewritten:
// an opening line or a caption he wrote himself is never overwritten.
import { conflict, invalid } from '../core/errors.js';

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

/**
 * The package with hook `index` chosen: `{ pkg, captionChanged }`, or null when it is the chosen one already.
 * Pure: returns a new package, never changes `pkg`.
 * @throws 422 for an index that is not one of the hooks; 409 when the hook scene no longer starts with the old hook.
 */
export function chooseHook(pkg, index) {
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
  return {
    pkg: {
      ...pkg,
      recommendedHook: index,
      hookRationale: hooks[index].rationale ?? pkg.hookRationale,
      scenes: scenes.map((s, i) => (i === at ? { ...s, narration } : s)),
      ...(captionChanged ? { platforms: { ...pkg.platforms, instagram: { ...ig, caption: [captionLine(newText), ...rest].join('\n') } } } : {}),
    },
    captionChanged,
  };
}
