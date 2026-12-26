// Choosing a cover on the Post screen: the question first when it takes his approval away, one request, then the covers and the AI pick are
// read again. Moved out of post.route.js (UI3 step 5b) as it was. $, here(), state() as in decide.wire.js; set = change the screen's state.
import { STRINGS, fmt } from '../../strings/en.js';
import { WRITE } from '../../strings/en.write.js';
import { focusInPlace } from '../../core/focus-in-place.js';
import { lostReply } from '../../core/write-guard.js';
import { changeStep } from './caption.model.js';
import { loadCovers } from './post.api.js';

const V = STRINGS.cover;

/** posted() = everything of this video is out, so no post waits that a new cover would hold: no question then, and onPosted() after the change. */
export function createCoverWire({ id, api, calls, $, here, state, set, draw, may, allow, ended, restore, readPicks, why, posted = () => false, onPosted = () => {} }) {
  /** The control that asked for this cover change. */
  const coverOpener = (pending) => {
    if (pending === 'clear') return '[data-undo="cover"]';
    return pending.undoPick ? `[data-undo="${pending.undoPick}"]` : `.cv[data-run="${pending.run}"][data-id="${pending.id}"]`;
  };

  function coverChange(pending) {
    if (!may('cover')) return undefined; // one request at a time: a press while one runs is ignored (no answers out of order)
    set({ coverPending: pending, coverError: '', open: 'cover' });
    const revokes = !posted() && (Boolean(state().data.approvalId) || (Boolean(pending?.undoPick) && state().coverPick?.revokesApproval === true)); // the server's word on an AI pick Undo
    if (changeStep({ approved: revokes, confirmed: false }) === 'warn') {
      set({ coverStep: 'warn' }); draw(); focusInPlace($('#p-cover [data-hold="cv"]')); return undefined;
    }
    return coverAction('confirm');
  }
  async function coverAction(kind) {
    if (!may(kind === 'confirm' ? 'cover' : 'coverKeep')) return;
    const pending = state().coverPending;
    set({ coverStep: 'edit', coverPending: null });
    if (kind !== 'confirm' || !pending) { draw(); if (pending) $(coverOpener(pending))?.focus(); return; }
    if (!allow(coverOpener(pending))) { draw(); restore(coverOpener(pending)); return; }
    set({ coverBusy: true }); draw();
    let saved = false;
    try {
      if (pending === 'clear') await calls.clearCover(state().data.renderId);
      else if (pending.undoPick) await calls.undoPick(id, pending.undoPick);
      else await calls.chooseCover(state().data.renderId, pending);
      saved = true;
      const covers = await loadCovers(api, state().data.renderId);
      set({ covers, ...(await readPicks(covers)) });
    } catch (err) {
      set({ coverError: saved ? WRITE.coverSaved : lostReply(err) ? WRITE.unknown : fmt(V.failed, { why: why(err) }) });
      if (pending.undoPick) { // the pick may be gone (409): read the picks again so the next Undo is the right one
        const covers = await loadCovers(api, state().data.renderId).catch(() => state().covers);
        set({ covers, ...(await readPicks(covers)) });
      }
    }
    if (here()) {
      ended({ coverBusy: false }); draw();
      if (saved && posted()) return onPosted();
      restore($(coverOpener(pending)) ? coverOpener(pending) : '#p-cover .cv');
    }
  }

  return Object.freeze({ change: coverChange, act: coverAction });
}
