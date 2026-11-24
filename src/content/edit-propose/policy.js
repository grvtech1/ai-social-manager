// R5 P3a (plan 3 and 4): the limits and refusals of AI edit suggestions. Constants and one pure check, nothing else.

export const MAX_ITEMS = 12; // changes in one proposal
export const REASON_MAX = 160; // characters of one change's reason
export const REPLY_MAX = 300; // characters of the model's own one-line reply
export const REQUEST_MIN = 3;
export const REQUEST_MAX = 400; // his request, as the AI Edit chat takes it (CHAT_MAX)
export const MAX_WORDS = 3000; // spoken words shown to the model (the app's own MAX_TRANSCRIPT_WORDS)
export const MAX_CUES = 400; // caption cues shown to the model
export const MAX_LINES = 200; // script lines shown to the model (the take plan's own cap)
export const MAX_POINTS = 10; // points a package may hold
export const MAX_CUT_SHARE = 0.25; // of the spoken time, per proposal
export const MAX_NEST = 8; // how deep an answer is looked into
export const MAX_NODES = 2000; // how many values of one change are looked at
export const DIFF_MAX_RESULT_BYTES = 32 * 1024; // a stored proposal bigger than this gets no per-item diffs when it is read (the stored cap is 64 KB)

export const CHECK_AGAINST_VOICE = 'check against voice';

/** Versions made outside the app's own render (Stage import, native 3D reel): a baked picture the editor cannot change. */
export const BAKED_CREATORS = Object.freeze(['import', 'reels.render']);
/** AI Edit routes that cost nothing; 'main' may cost money and is never used for suggestions. */
export const FREE_MODES = Object.freeze(['free', 'local']);

export const REFUSAL = Object.freeze({
  baked: 'Made in Stage/3D: change it there and import again',
  paid: 'Suggestions use only free AI. Switch AI Edit to Free in Settings.',
  unknown: 'Suggestions are not available: it is not known how this version was made',
});

/**
 * May a suggestion move a point? Only when the caller states it: `ctx.pointOrderFixed === false` (the recording's order is
 * free). A missing, non-boolean or true value means fixed or unknown, and unknown fails closed.
 */
export const movesAllowed = (ctx) => ctx !== null && typeof ctx === 'object' && ctx.pointOrderFixed === false;

/**
 * Why suggestions must not be made for this version and route, or null. `ctx.createdBy` is the version's created_by
 * and `ctx.imported` the render's imported flag (a baked reel keeps it even when a later version is not marked);
 * `ctx.aiMode` is aiEdit.ai (absent = the app's default, 'free'). Unknown origin fails closed.
 */
export function refusalFor(ctx) {
  const c = ctx !== null && typeof ctx === 'object' ? ctx : {};
  if (c.imported === true || BAKED_CREATORS.includes(c.createdBy)) return REFUSAL.baked;
  if (typeof c.createdBy !== 'string' || c.createdBy === '') return REFUSAL.unknown;
  if (!FREE_MODES.includes(c.aiMode === undefined ? 'free' : c.aiMode)) return REFUSAL.paid;
  return null;
}
