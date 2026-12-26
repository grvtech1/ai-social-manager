// W0.3: the stop-and-ask list's controller: reads the words a voice run stopped on, keeps what he types, saves it and asks for the
// voice again. Nothing is written just by opening the page. A failed read shows no list (the voice row keeps its own status);
// a refused save keeps what he typed and says why under the word (bad letters) or above the buttons. After a save the page looks
// again now and then, so a voice that stops on new words shows the new list instead of the old "saved" note.
import { fromPending, withTyped, rowsReady, payloadOf, badLetters } from './voice-words.model.js';
import { errorParts } from './make.api.js';
import { STRINGS, fmt } from '../../strings/en.js';

const WATCH_MS = 5000;
const WATCH_ROUNDS = 120; // about ten minutes, then the page stops looking (a reload reads the list again)

/** A refused save -> the ui patch: letters under their words, any other reason above the buttons. */
function failed(err) {
  const bad = badLetters(err);
  const errors = Object.fromEntries((bad?.rows ?? []).map((r) => [r.key, { chars: r.chars }]));
  return { errors, error: !bad || bad.rest > 0 ? [errorParts(err).message, errorParts(err).fix].filter(Boolean).join(' ') : '' };
}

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

  /** After a save: look at the list now and then; a new stop replaces the "saved" note with its own list. */
  function watch(round = 0) {
    if (round >= WATCH_ROUNDS) return;
    const schedule = ctx.schedule ?? ((fn, ms) => setTimeout(fn, ms));
    schedule(async () => {
      if (!ctx.alive() || !now()?.done) return;
      const next = fromPending(await ctx.calls.voiceWords(ctx.id).catch(() => null));
      if (!ctx.alive() || !now()?.done) return;
      if (next.stopped && next.words.length) { ctx.set({ vw: next }); ctx.draw(); return; }
      watch(round + 1);
    }, WATCH_MS);
  }

  async function save() {
    const vw = now();
    if (!vw || vw.busy || !rowsReady(vw)) return;
    put({ busy: true, error: '', errors: {} });
    ctx.draw();
    try {
      const got = await ctx.calls.saveVoiceWords(ctx.id, payloadOf(vw), vw.stopped);
      if (typeof got?.notStarted === 'string' && got.notStarted) put({ busy: false, done: false, notice: fmt(STRINGS.make.voiceNotStarted, { why: got.notStarted }) });
      else { put({ busy: false, done: true }); watch(); ctx.start?.refresh(); } // an open start panel no longer says that the voice stopped
    } catch (err) {
      put({ busy: false, ...failed(err) });
    }
    ctx.draw();
  }

  function dismiss() {
    if (!now()) return;
    put({ hidden: true });
    ctx.draw();
  }

  /** From "What stopped" of the start panel: the list again (also after Not now, or when the voice stopped while the page was open), with the focus in it. */
  async function show() {
    if (!now()?.stopped || now().done) await load();
    if (!now()) return;
    put({ hidden: false });
    ctx.draw();
    ctx.$('[data-vw]')?.focus();
  }

  return Object.freeze({ load, type, save, dismiss, show });
}
