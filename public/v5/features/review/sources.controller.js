import { createWriteGuard, lostReply } from '../../core/write-guard.js';
import { readSettings } from './remake.api.js';
import { sameReview, warnings } from './remake.model.js';
import { loadReview } from './review.api.js';
import { confirmSource } from './sources.api.js';
import { flaggedOf } from './sources.model.js';
import { SOURCES as T } from '../../strings/en.sources.js';

/** followed = this page shows how the new checks end (remake.panel.js). blocked() = the sentence of other work on this video, or ''. The write also starts the checks, so it asks first and is sent once. */
export function sourcesController({ detail, api, paint, reload, done = false, followed = true, blocked = () => '', onBusy = () => {}, onDone = () => {}, now }) {
  const fresh = createWriteGuard(now);
  let alive = true;
  let busy = false;
  let state = { contentId: detail.item.id, flagged: flaggedOf(detail), phase: 'idle', say: '', done, followed };

  function show(next) {
    if (!alive) return;
    state = { ...state, say: '', ...next };
    paint(state);
  }

  async function ask(id) {
    fresh(id); // the second tap of this press must not answer the question it opens
    if (blocked()) return show({ say: T.wait });
    busy = true;
    const settings = await readSettings(api);
    busy = false;
    show({ phase: 'ask', id, auto: warnings(detail, settings, 'qc').auto });
  }

  /** Source ids are only places in a list (s1, s2): the page he read must still be the one behind this id, on the same version and checks. */
  const sameSource = (latest) => {
    const read = state.flagged.check.find((c) => c.id === state.id);
    return sameReview(detail, latest) && flaggedOf(latest).check.some((c) => c.id === read.id && c.url === read.url);
  };

  async function confirm() {
    if (!fresh(state.id)) return;
    if (blocked()) return show({ phase: 'idle', say: T.wait });
    busy = true;
    onBusy(true);
    show({ phase: 'sending' });
    let sent = false;
    try {
      const latest = await loadReview(api, detail.item.id);
      if (!alive) return;
      if (!sameSource(latest)) return await reload(latest);
      sent = true;
      await confirmSource(api, detail.item.id, state.id, detail.version.id);
      if (!alive) return;
      onDone();
      await reload();
    } catch (err) {
      show({ phase: !sent ? 'unread' : lostReply(err) ? 'unknown' : 'refused' });
    } finally {
      busy = false;
      onBusy(false);
    }
  }

  async function press(act, id) {
    if (!alive || busy) return;
    if (act === 'ask' && state.phase === 'idle' && state.flagged.check.some((c) => c.id === id)) return ask(id);
    if (act === 'back' && state.phase === 'ask') return show({ phase: 'idle' });
    if (act === 'confirm' && state.phase === 'ask') return confirm();
    if (act === 'reload' && ['unread', 'unknown', 'refused'].includes(state.phase)) return reload();
  }

  paint(state);
  return Object.freeze({
    press,
    sending: () => state.phase === 'sending' || state.phase === 'unknown',
    /** The wait sentence is over. */
    unsay() { if (state.say) show({}); },
    cleanup() { alive = false; },
  });
}
