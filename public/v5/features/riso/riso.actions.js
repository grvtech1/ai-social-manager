// What his presses on the paper reel desk do. Each write is one press, once: nothing here starts by itself.
import { RISO as R } from '../../strings/en.riso-desk.js';
import { createWriteGuard } from '../../core/write-guard.js';
import { reelFacts, nextStep } from './step.model.js';
import { askModel } from './voice.ask.js';
import { overridesOf } from './takes.view.js';
import { audioUrl } from './riso.api.js';
import { plainError } from './riso.data.js';

/** ctx: { id, calls, get() -> { data, ui, seeds }, setUi(patch), load(), saveChoices(choices), focus(name), play(url), local() }. */
export function createRisoActions(ctx) {
  const { id, calls, setUi } = ctx;
  const allow = createWriteGuard();

  /** One write at a time; the page reads again whatever the answer was, and a refusal is said in the server's words. */
  async function send(key, write) {
    if (ctx.get().ui.busy || !allow(key)) return;
    setUi({ busy: true, error: null });
    let error = null;
    try {
      await write();
    } catch (err) {
      error = plainError(err);
    }
    setUi({ busy: false, error, stopAsk: false, ...(error ? {} : { ask: null }) });
    await ctx.load();
    ctx.focus(error ? 'error' : 'main');
  }

  const facts = () => reelFacts(ctx.get().data.detail, ctx.get().data.jobs);
  const next = () => nextStep(ctx.get().data.detail, ctx.get().data.jobs);
  const pick = (key) => send(key, () => calls.pick(id, overridesOf(ctx.get().data.takes, ctx.get().ui.choices)));

  async function openAsk() {
    setUi({ busy: true, error: null });
    try {
      // The week's use is shown when it can be read; without it the ask says so and still waits for his press.
      const [accounts, week] = await Promise.all([calls.accounts(), calls.week().catch(() => null)]);
      setUi({ busy: false, ask: { accounts, week } });
      ctx.focus('voice-no'); // the harmless answer has the focus
    } catch (err) {
      setUi({ busy: false, error: plainError(err) });
    }
  }

  const ACTS = {
    redraw: () => send('redraw', () => calls.redraw(ctx.get().data.detail.video.contentId)),
    'voice-ask': openAsk,
    'voice-no': () => { setUi({ ask: null }); ctx.focus(facts().voiceDone ? 'voice-again' : 'main'); },
    'voice-start': () => {
      const { ui, data, seeds } = ctx.get();
      if (!ui.ask) return;
      const ask = askModel({ lines: data.detail.readiness?.unitCount ?? 0, takes: seeds, accounts: ui.ask.accounts, week: ui.ask.week, account: ui.account });
      if (ask.canStart) send('voice', () => calls.voice(id, ask.selected));
    },
    local: () => {
      const name = ctx.local().trim();
      if (!name) { setUi({ error: R.local.empty }); return; }
      send('local', () => calls.localVoice(id, name));
    },
    'stop-ask': () => { setUi({ stopAsk: true }); ctx.focus('stop-no'); },
    'stop-no': () => { setUi({ stopAsk: false }); ctx.focus('stop'); },
    'voice-stop': () => send('voice-stop', () => calls.stopVoice(ctx.get().data.detail.activeVoiceRunId)),
    'video-stop': () => send('video-stop', () => calls.stopRender(next().stepId)),
    'video-unqueue': () => send('video-unqueue', () => calls.stopJob(next().jobId)),
    pick: () => pick('pick'),
    repick: () => pick('repick'),
    use: () => send('use', () => calls.accept(next().stepId)),
    timing: () => send('timing', () => calls.timing(id)),
    stills: () => send('stills', () => calls.pictures(id)),
    'pictures-ok': () => send('pictures-ok', () => calls.accept(next().stepId)),
    render: () => send('render', () => calls.render(id, facts().voiceDir)),
    send: () => send('send', () => calls.file(id, 'save')),
    'file-check': () => send('file-check', () => calls.file(id, 'dry')),
    'file-save': () => send('file-save', () => calls.file(id, 'save')),
    'show-takes': () => setUi({ showTakes: !ctx.get().ui.showTakes }),
    others: ({ unit }) => {
      const open = new Set(ctx.get().ui.open);
      if (!open.delete(unit)) open.add(unit);
      setUi({ open });
    },
    choose: ({ unit, seed }) => {
      const choices = { ...ctx.get().ui.choices, [unit]: Number(seed) };
      ctx.saveChoices(choices);
      setUi({ choices });
      ctx.focus(`play-${unit}-${seed}`);
    },
    play: ({ file }) => ctx.play(audioUrl(ctx.get().data.pickId, file)),
  };

  return Object.freeze({
    run(act, dataset) {
      if (Object.hasOwn(ACTS, act)) ACTS[act](dataset);
    },
  });
}
