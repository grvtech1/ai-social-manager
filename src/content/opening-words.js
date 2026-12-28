// The hook of a video that starts from his recording: the words its first sentence begins with. Its own small module, so that the
// captions read it without the story planner.
const HOOK_MAX = 120;

/**
 * The opening words, at most `max` characters, cut at a word with no "…": point 1's narration then starts with the hook
 * exactly (QC hook.matches). A first word longer than that (never, words are 40 characters at most) is cut as is.
 */
export function openingWords(text, max = HOOK_MAX) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max + 1).replace(/\s+\S*$/, '');
  return cut || text.slice(0, max);
}
