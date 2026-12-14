// W0.3: the stop-and-ask list's controller: reads the words a voice run stopped on, keeps what he types, saves it and asks for the
// voice again. Nothing is written just by opening the page. A failed read shows no list (the voice row keeps its own status);
// a refused save keeps what he typed and says why under the word (bad letters) or above the buttons.
import { fromPending, withTyped, rowsReady, payloadOf, badLetters } from './voice-words.model.js';
import { plainError } from './make.api.js';

export function createVoiceWords(ctx) {
  const now = () => ctx.ui.vw;
  const put = (next) => { ctx.set({ vw: Object.freeze({ ...now(), ...next }) }); };

  async function load() {
    try {
      const data = await ctx.calls.voiceWords(ctx.id);
      if (ctx.alive()) { ctx.set({ vw: fromPending(data) }); ctx.draw(); }
    } catch { /* no list: the voice row still shows what it knows */ }
  }

  /** He typed in one box: no redraw (the box keeps its caret); the Save button follows the boxes. */
  function type(key, value) {
    if (!now()) return;
    ctx.set({ vw: withTyped(now(), key, value) });
    const save = ctx.$('[data-act="vw-save"]');
    if (save) save.disabled = !rowsReady(now());
  }

  async function save() {
    const vw = now();
    if (!vw || vw.busy || !rowsReady(vw)) return;
    put({ busy: true, error: '', errors: {} });
    ctx.draw();
    try {
      await ctx.calls.saveVoiceWords(ctx.id, payloadOf(vw), vw.stopped);
      put({ busy: false, done: true });
    } catch (err) {
      const bad = badLetters(err);
      put({ busy: false, ...(bad ? { errors: { [bad.key]: { chars: bad.chars } } } : { error: plainError(err) }) });
    }
    ctx.draw();
  }

  function dismiss() {
    if (!now()) return;
    put({ hidden: true });
    ctx.draw();
  }

  return Object.freeze({ load, type, save, dismiss });
}
