// UI3, Script screen: new words make a new version of the video. Changes he made in Edit and has not saved stand on the version before it and do not come
// along, so they stop it here, before anything is sent. (Earlier versions has its own check: ctl.versions.js, the server asks for the draft there.)
import { OLD as O } from '../../strings/en.script-tries.js';
import { plainError } from './script.api.js';

/**
 * Runs write(), the call that makes the new version, and gives { answer }. { stop: why } when it was not sent. Reading the draft makes an empty one when
 * there is none, so a draft with nothing of his in it is put on the new version: Edit then opens on it. When that fails, Edit offers the same step.
 * A video that Edit refuses to open (409, 422) keeps nothing of his there.
 */
export async function keepingEdit(ctx, write) {
  let draft;
  try {
    draft = await ctx.calls.draft(ctx.id);
  } catch (err) {
    if (err?.status === 409 || err?.status === 422) return { answer: await write() };
    return { stop: plainError(err, { read: true }) };
  }
  if (draft.dirty && !draft.stale) return { stop: O.unsaved, toEdit: ctx.id };
  const answer = await write();
  if (!draft.dirty) await ctx.calls.draftReset(ctx.id, draft.rev).catch(() => null);
  return { answer };
}
