// R5 P5b: the AI Edit chat answer as a card. Pure: no DOM, nothing it is given is changed.
// With the switch aiEdit.proposals on, the chat job (src/content/edit-chat-draft.js) answers { by, reply, changed, errors } plus
// `draftRev` (it put something in the draft) or `proposal` (it asked for suggestions). Those two fields are what make it a card;
// every other answer (the switch off, a refusal, "already so") keeps the plain line the tab has always drawn.
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const TEXT_MAX = 400;
const ERROR_MAX = 300;
const ERRORS_SHOWN = 5;

/** The result of a chat job as { text, errors, seeChanges, seeSuggestions, storyboardNote }, or null when it is not a draft answer. */
export function chatReplyModel(result) {
  if (!isObj(result) || typeof result.reply !== 'string') return null;
  const drafted = Number.isSafeInteger(result.draftRev);
  const proposed = isObj(result.proposal);
  if (!drafted && !proposed) return null;
  return {
    text: result.reply.slice(0, TEXT_MAX),
    errors: (Array.isArray(result.errors) ? result.errors : []).filter((e) => typeof e === 'string' && e.trim()).slice(0, ERRORS_SHOWN).map((e) => e.slice(0, ERROR_MAX)),
    seeChanges: drafted,
    seeSuggestions: proposed,
    storyboardNote: drafted,
  };
}
