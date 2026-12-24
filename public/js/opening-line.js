/** Line 1 after a save of the script form: the recommended hook when it was changed there, else the line as stored (it may say more than the hook). */
export function openingLine(original, hooks, chosen) {
  const untouched = chosen === original.recommendedHook && hooks[chosen].text === original.hooks[chosen].text.trim();
  return untouched ? original.scenes[0].narration : hooks[chosen].text;
}
