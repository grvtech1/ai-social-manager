// UI3 "Before the voice is made", points 3 and 2: sending his order, and asking for the quick video. One request at a time, shared with every other
// press of the plan (ui.busy); after any answer, a refusal or a lost one too, the plan is read again. Nothing is ever sent again by itself, and his words
// stay in the box until the app has taken them.
import { SAY } from '../../strings/en.plan-watch.js';
import { lostReply } from '../../core/write-guard.js';

export const NO_SAY = Object.freeze({ text: '', sent: false, error: '' });
const MIN = 3; // letters, the route's own limit

export function createSay({ id, calls, load, setUi, focus, get, gone }) {
  const free = () => !get().ui.busy && get().model?.tools.on === true;
  const put = (key, patch) => ({ [key]: Object.freeze({ ...get().ui[key], ...patch }) });

  /** One write for the part `key` of the page ('say' or 'quick'): its error stands there. */
  async function send(key, request, done) {
    setUi({ busy: true, ...put(key, { error: '' }) });
    const error = await request().then(() => null, (err) => err);
    if (gone()) return;
    await load({ quiet: true });
    if (gone()) return;
    setUi({ busy: false, ...put(key, error ? { error: lostReply(error) ? SAY.lost : SAY.refused } : done) });
  }

  function submit() {
    if (!free()) return;
    const text = get().ui.say.text.replace(/\s+/g, ' ').trim();
    if (text.length < MIN) { setUi(put('say', { error: SAY.empty })); focus('say'); return; }
    const { asks } = get().model;
    send('say', () => calls.say(id, text, asks), { text: '', sent: true });
  }

  /** true = the press was one of these two. */
  function click(ev) {
    const button = ev.target.closest('[data-saysend], [data-quick]');
    if (!button) return false;
    if (button.getAttribute('aria-disabled') === 'true') return true;
    if (button.dataset.quick === undefined) submit();
    else if (free()) send('quick', () => calls.makeQuick(id), {});
    return true;
  }
  return Object.freeze({ click, submit });
}
