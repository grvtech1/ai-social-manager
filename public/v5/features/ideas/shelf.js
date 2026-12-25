// App v5 Ideas: what he took off the board. "Later" is kept in this browser (the same list the older screen uses) and nothing is sent. "Not for
// me" is held for the Undo time and then sent: the server has no way to bring a removed topic back, so nothing goes until the time is over, he
// removes another, or he leaves the screen. One Undo at a time. Pure: the clock, the storage and the api are passed in.
import { createCommitWindow, UNDO_WINDOW_MS } from '../../../v2/features/ideas/ideas.model.js';
import { forgetLater, readLater, rememberLater, writeLater } from '../../../v2/features/ideas/ideas.later.js';
import { lostReply } from '../../core/write-guard.js';
import { dropTopic } from './ideas.api.js';

export function createShelf({ api, storage, timers = globalThis, onChange = () => {}, onFail = () => {} }) {
  let laterIds = readLater(storage);
  const hidden = new Set(); // removed here: off the board even before the server has it
  let last = null; // { kind: 'later' | 'drop', id, title } while Undo is offered
  let wasLater = false; // the removed story sat in Later: Undo puts it back there
  let timer = null;
  let failed = null; // a removal that did not go through: { title, why, lost }, shown until he closes it

  let leaving = false; // the page is closing

  const stopTimer = () => { if (timer !== null) timers.clearTimeout(timer); timer = null; };
  const offer = (next) => {
    stopTimer();
    last = next;
    failed = null;
    timer = timers.setTimeout(() => { timer = null; last = null; onChange(); }, UNDO_WINDOW_MS);
    onChange();
  };
  const save = (ids) => { laterIds = ids; writeLater(storage, ids); };

  const held = createCommitWindow({
    timers,
    commit: (item) => dropTopic(api, item.id, item.reason, leaving ? { keepalive: true } : undefined),
    onError: (err, item) => {
      hidden.delete(item.id);
      if (last?.id === item.id) { stopTimer(); last = null; }
      failed = Object.freeze({ title: item.title, why: `${err?.message ?? err}`.replace(/\.?$/, '.'), lost: lostReply(err) });
      onFail(err, item);
      onChange();
    },
  });

  return Object.freeze({
    state: () => Object.freeze({ laterIds: [...laterIds], hidden: new Set(hidden), last, failed }),
    closeFailed() { failed = null; onChange(); },
    later(story) {
      held.flush(); // one Undo at a time: an earlier removal goes now
      save(rememberLater(readLater(storage), story.id));
      offer({ kind: 'later', id: story.id, title: story.title });
    },
    drop(story, reason) {
      wasLater = laterIds.includes(story.id);
      if (wasLater) save(forgetLater(readLater(storage), story.id));
      hidden.add(story.id);
      held.stage({ id: story.id, title: story.title, reason });
      offer({ kind: 'drop', id: story.id, title: story.title });
    },
    /** Takes back the last Later or removal; null when there is nothing left to take back. */
    undo() {
      if (!last) return null;
      const done = last;
      if (done.kind === 'drop') {
        if (!held.undo()) return null;
        hidden.delete(done.id);
        if (wasLater) save(rememberLater(readLater(storage), done.id));
      } else {
        save(forgetLater(readLater(storage), done.id));
      }
      stopTimer();
      last = null;
      onChange();
      return done;
    },
    putBack(id) { save(forgetLater(readLater(storage), id)); onChange(); },
    /** Another tab changed the list. */
    reread() { laterIds = readLater(storage); onChange(); },
    /** Sends a removal that is still waiting (the screen is closing). */
    flush({ keepalive = false } = {}) { leaving = keepalive; held.flush(); },
  });
}
