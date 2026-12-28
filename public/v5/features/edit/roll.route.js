// The Edit screen's part for a video made of several takes: the player's face (roll.video.js), the preview that is still
// being made, and a command turned back into the takes' numbers at the click that made it. With one take it hands back
// the element and the command as they are, and asks nothing.
import { STRINGS, fmt } from '../../strings/en.js';
import { takesUsed } from './roll.model.js';
import { sendable } from './roll.plan.model.js';
import { createRollVideo } from './roll.video.js';

const E = STRINGS.edit;
const EVERY = 4000; // ms between looks at a preview that is being made
const TRIES = 450; // half an hour: long takes take minutes

/** What stands where the player is while the preview is being made: { text, note }; else null. */
export function rollWait(take) {
  const roll = take?.roll;
  return roll?.state === 'making' ? { text: fmt(E.rollMaking, { n: roll.takeIds.length }), note: E.rollMakingNote } : null;
}

/**
 * calls: editApi; state(): the screen state; select(selector); apply(takes): the screen takes a new takes answer in;
 * fail(err): says it; signal: ends the looks. -> { bind(element, signal), video(), place(), wire(command), check() }.
 */
export function createRollPart({ calls, id, state, select, apply, fail, signal, timers = globalThis }) {
  let face = null; // { element, video }
  let asked = null; // the takes the last answer was for (the page's load first), so one the server leaves out is not asked for ever
  let looking = false;
  let timer = null;
  let left = TRIES;
  signal.addEventListener('abort', () => timers.clearTimeout(timer), { once: true });

  async function look() {
    timer = null;
    if (looking || signal.aborted) return;
    looking = true;
    try {
      const takes = await calls.takes(id);
      if (!signal.aborted) apply(takes);
    } catch (err) {
      if (!signal.aborted) fail(err);
    } finally {
      looking = false;
    }
    if (!signal.aborted) wait();
  }
  /** While the preview is being made, look again. */
  function wait() {
    if (timer !== null || looking || left <= 0 || state()?.take?.roll?.state !== 'making') return;
    left -= 1;
    timer = timers.setTimeout(look, EVERY);
  }

  const current = () => {
    const element = select('#e-video');
    return face && face.element === element ? face.video : element;
  };
  /** The preview file stopped playing: the takes' own files go on from the same moment, with nothing said. */
  function broken() {
    const before = current();
    const [t, playing] = [before?.currentTime ?? 0, before?.paused === false];
    apply({ ...state().raw.takes, roll: { state: 'failed', takes: [] } });
    const video = current();
    if (!video) return;
    video.currentTime = t;
    if (playing) video.play().catch(() => {}); // the button follows the element's own events
  }

  return Object.freeze({
    /** The element the player is bound to from here on, or its roll face. */
    bind(element, stop) {
      let last = state().take.roll;
      face = last && element ? { element, video: createRollVideo({ video: element, roll: () => { last = state()?.take?.roll ?? last; return last; }, signal: stop, led: true }) } : null;
      if (face && !last.fileOf) element.addEventListener('error', broken, { once: true, signal: stop });
      return face?.video ?? element;
    },
    /** The player as the page reads it: screen time. */
    video: current,
    /** A moment of the video as the take and the second the server knows: [takeId, seconds]. */
    place(takeId, time) {
      const at = state().take?.roll?.at(time);
      return at ? [at.takeId, at.time] : [takeId, time];
    },
    /** The command for the server, as a list; throws what cannot be done on a video of several takes. */
    wire(command) {
      const s = state();
      return s.take?.roll ? sendable(command, s.take.roll, s.plan) : [command];
    },
    /** After the draft or the screen changed: ask for the takes again when the video has come to use one the preview lacks. */
    check() {
      const s = state();
      const used = takesUsed(s?.plan);
      const key = [...used].sort().join(' ');
      const changed = asked !== null && asked !== key;
      asked = key;
      const held = new Set((s.raw.takes?.roll?.takes ?? []).map((t) => t.id));
      if (changed && used.length > 1 && used.some((takeId) => !held.has(takeId))) look();
      else wait();
    },
  });
}
