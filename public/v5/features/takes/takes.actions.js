// What his presses do on the Takes screen. Only one write at a time (a second press while one runs does nothing), the screen
// reads the server again before the buttons come back, and anything that loses something is asked first.
import { fmt } from '../../strings/en.js';
import { TAKES } from '../../strings/en.takes.js';
import { MAX_RANGES, partFor, withOut, withPart, withoutOut, withoutPart } from './marks.model.js';

/** What a failed write says. `kind`: 'stop' | 'remove' | anything else. */
export function failText(err, kind) {
  if (!err?.status) return TAKES.noAnswer;
  if (kind === 'stop' && err.status === 409) return TAKES.tooLate;
  if (kind === 'remove' && /content version/.test(err.message)) return TAKES.removeRefused;
  // The delete fails as a whole while the app still has the file open (its light copy being made): nothing is removed.
  if (kind === 'remove' && err.status >= 500) return TAKES.removeBusy;
  return [err.message || TAKES.generic, err.hint].filter(Boolean).join(' ');
}

/**
 * id: the video. get() -> { model, ui }. setUi(patch) draws. load() reads the server again. focus(name): data-focus.
 * changed({ planAt, excludes }): he changed a take after that choice was made; `excludes` are the ranges as they were. seek(seconds): play the open take from there.
 */
export function createTakesActions({ id, calls, get, setUi, load, focus, changed, seek }) {
  const stripOf = (takeId) => get().model?.strips.find((s) => s.id === takeId) ?? null;

  async function write(call, { done = '', take = null, touches = false, kind = '' } = {}) {
    if (get().ui.busy) return;
    const planAt = get().model?.planAt;
    const excludes = Object.fromEntries((get().model?.strips ?? []).map((s) => [s.id, s.exclude]));
    setUi({ busy: true, ask: null, said: null });
    let said;
    try {
      await call();
      if (touches && planAt) changed({ planAt, excludes });
      said = done ? { text: done, tone: 'ok', take } : null;
    } catch (err) {
      said = { text: failText(err, kind), tone: 'bad', take };
    }
    await load();
    setUi({ busy: false, said: said && said.take && !stripOf(said.take) ? { ...said, take: null } : said });
  }

  const ask = (kind, take = null) => { if (get().ui.busy) return; setUi({ ask: { kind, take }, said: null, marking: null }); focus('ask-no'); };
  const stillAsked = (kind, take) => (kind === 'choose' ? get().model?.choice : kind === 'join' ? get().model?.notInVideo : stripOf(take));
  // A question that warns of what will be lost is worded from what the server has now: an approval, or tellings picked in
  // Edit, may have come from another tab while this one stood.
  async function askFresh(kind, take = null) {
    if (get().ui.busy) return;
    setUi({ busy: true, ask: null, said: null, marking: null });
    if ((await load()) === false) { setUi({ busy: false, said: { text: TAKES.noAnswer, tone: 'bad', take } }); return; }
    setUi({ busy: false });
    if (stillAsked(kind, take)) ask(kind, take);
  }
  // The whole list is sent, so it is made from what the server has now, not from what was on screen: a part marked meanwhile
  // is never erased. Read straight from the server: the screen's own reading is dropped once he has left, and his mark
  // must still be written.
  const exclude = (strip, rangesOf, done) => write(async () => {
    const fresh = (await calls.takes(id)).takes.find((t) => t.id === strip.id);
    if (!fresh) throw new Error('not read');
    await calls.exclude(fresh.id, rangesOf({ exclude: fresh.exclude ?? [], seconds: fresh.seconds }));
  }, { done, take: strip.id, touches: true });

  async function leaveOut(strip) {
    if (strip.exclude.length >= MAX_RANGES) { setUi({ ask: null, said: { text: TAKES.outFull, tone: 'bad', take: strip.id } }); return; }
    await exclude(strip, (now) => withOut(now.exclude, now.seconds), fmt(TAKES.outDone, { take: strip.label }));
    focus(`back:${strip.id}`);
  }

  const answers = {
    out: (strip) => leaveOut(strip),
    hear: (strip) => write(() => calls.hear(id, [strip.id], get().model.reader, get().model.toHear, get().model.asks), { done: TAKES.hearSent, take: strip.id }),
    remove: (strip) => write(() => calls.remove(strip.id), { done: fmt(TAKES.removed, { name: strip.name }), take: strip.id, kind: 'remove' }),
    choose: () => write(() => calls.choose(id, get().model.asks), { done: TAKES.chooseSent }),
    join: () => write(() => calls.join(id), { done: TAKES.joinSent }),
  };

  const acts = {
    open: ({ take }) => {
      setUi({ open: get().ui.open === take ? null : take, marking: null, ask: null, said: null });
      focus(`open:${take}`);
    },
    out: ({ take }) => {
      const strip = stripOf(take);
      if (strip?.used) ask('out', take);
      else if (strip) leaveOut(strip);
    },
    back: async ({ take }) => {
      const strip = stripOf(take);
      if (!strip) return;
      await exclude(strip, (now) => withoutOut(now.exclude, now.seconds), fmt(TAKES.backDone, { take: strip.label }));
      focus(`out:${take}`);
    },
    // The button pressed goes away: the keyboard is put on the first word, where marking starts.
    mark: ({ take }) => {
      if (get().ui.busy) return;
      setUi({ marking: { take, first: null, last: null }, ask: null, said: null });
      focus(`word:${take}:0`);
    },
    'mark-stop': ({ take }) => { setUi({ marking: null }); focus(`mark:${take}`); },
    // While marking, a press picks the first word and then the last; otherwise it plays from that word.
    word: ({ take, i, start }) => {
      const m = get().ui.marking;
      if (m?.take !== take) { seek(Number(start)); return; }
      const at = Number(i);
      setUi({ marking: m.first === null || m.last !== null ? { take, first: at, last: null } : { ...m, last: at } });
    },
    'mark-save': async ({ take }) => {
      const strip = stripOf(take);
      const m = get().ui.marking;
      if (!strip || m?.take !== take || m.first === null || get().ui.busy) return;
      const part = partFor(strip.words, m.first, m.last ?? m.first);
      setUi({ marking: null });
      await exclude(strip, (now) => withPart(now.exclude, part), TAKES.markedDone);
      focus(`mark:${take}`);
    },
    'part-back': async ({ take, i }) => {
      const strip = stripOf(take);
      const part = strip?.exclude[Number(i)];
      if (part) await exclude(strip, (now) => withoutPart(now.exclude, part), TAKES.partDone);
    },
    // Words the app already has are replaced: ask first. A take with none has nothing to lose.
    hear: ({ take }) => {
      const strip = stripOf(take);
      if (!strip) return;
      if (strip.hasWords) return askFresh('hear', take);
      return write(() => calls.hear(id, [], get().model.reader, get().model.toHear, get().model.asks), { done: TAKES.hearSent, take });
    },
    remove: ({ take }) => ask('remove', take),
    stop: ({ job }) => write(() => calls.stop(job), { done: TAKES.stopped, kind: 'stop' }),
    start: () => write(() => calls.start(id)), // the page then says that they are being written
    choose: () => askFresh('choose'),
    join: () => askFresh('join'),
    'ask-no': () => {
      const was = get().ui.ask;
      if (!was) return;
      setUi({ ask: null });
      focus(was.take ? `${was.kind}:${was.take}` : was.kind);
    },
    'ask-yes': () => {
      const was = get().ui.ask;
      if (!was || get().ui.busy) return undefined;
      const strip = was.take ? stripOf(was.take) : null;
      if (was.take && !strip) { setUi({ ask: null }); return undefined; }
      return answers[was.kind](strip);
    },
  };

  return Object.freeze({ run: (act, data) => (Object.hasOwn(acts, act) ? acts[act](data) : undefined) });
}
