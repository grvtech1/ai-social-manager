// The first edit on the Edit screen: the slip above the text (first.view.js) and what a press on it does. An answer is
// one request with every line in it, so one Undo takes it back.
import { FIRST as F } from '../../strings/en.first.js';
import { answerCommands, everythingBack, firstModel, lostMarks, tellingCommands, textOf, versionCommands } from './first.model.js';
import { createHear } from './first.hear.js';
import { answerOf, heardLines } from './first.hear.model.js';
import { lineTime, clockText, lengthSaid } from './clock.model.js';
import { createOffer } from './first.offer.js';
import { compareCuts } from './compare.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { doneText, everythingButton, offerView, slipView, shortOfferView } from './first.view.js';

const AROUND = 1.5; // s of the sentences round another telling

/**
 * state(): { s, doc, clock }; into(selector, markup); select(selector); send(commands, after): one request in its turn, `after`
 * only when it was saved; undo(): one step back; draw(): the whole screen; drawText(): the text only;
 * closeMore(): puts the More menu away; showAll(): the tab with every line; find(selector): all of them; player: the page's
 * (first.hear.js), with wait() while its preview is being made; openSentence(k): the text at that sentence; heard(counts): how a listening went; make: first.offer.js;
 * keepInOrder(): the parts of a narrow page; rate(doc): what an estimate of a length goes by (clock.route.js options); signal: the page goes away.
 */
export function createFirst({ state, rate, into, select, send, undo, draw, drawText, closeMore, showAll, find, player, heard, make, keepInOrder, openSentence, signal }) {
  let done = null; // what the last answer did { kind, cut, kept, rev }: shown while one Undo takes exactly that back
  let busy = false;
  let comparison = null;
  let confirm = false; // the question of "Start from everything I said" is open
  let lost = 0;
  let going = null; // the plan with the short version he pressed, until the server's own is there
  let opened = new Set(); // the lines (ids) of the places he opened
  let askOpen = null; // the line whose small question is open
  let tellOpen = null; // the sentence whose other tellings are open
  let read = { doc: null, clock: null, plan: null, model: null };

  /** The first edit as the screen shows it now; null when this video has none. */
  function model() {
    const { s, doc, clock } = state();
    const plan = going ?? s?.pkg?.takePlan;
    if (!doc || !plan) return null;
    if (read.doc !== doc || read.clock !== clock || read.plan !== plan) {
      const { roll } = s.take;
      const wordsOf = roll ? roll.toWords : (_, a, b) => Array.from({ length: b - a + 1 }, (__, i) => a + i);
      read = { doc, clock, plan, model: firstModel({ doc, plan, clock, rate: rate(doc), wordsOf }) };
    }
    // Nothing is asked about a video that is approved as it is, nor on a draft that takes no change before a Reset.
    const quiet = s.draft.stale || (s.approved && !s.draft.dirty);
    return read.model && quiet ? { ...read.model, questions: [] } : read.model;
  }
  const asking = () => Boolean(model()?.questions.length);
  const hearing = () => (player.wait() ? 'wait' : player.ready() ? 'on' : 'none');
  const lastDone = () => (done && done.rev === state().s.draft.rev ? done : null);
  const say = (text) => { const p = select('#e-firstsay'); if (p) p.textContent = text; };
  const offer = createOffer({ make, state, draw: () => drawSlip(), signal });
  function drawSlip() {
    const m = model();
    if (comparison && (comparison.doc !== state().doc || comparison.plan !== read.plan || state().s?.draft.stale)) {
      comparison.close();
      comparison = null;
    }
    const old = offer.now();
    const opts = { done: lastDone(), busy, confirm, lost, hear: hearing(), hearing: hear.slip(), ask: old?.short ? { ai: old.ai, ...offer.state() } : null, locked: state().s?.draft.stale ? STRINGS.edit.resetFirst : '' };
    into('#e-first', m ? slipView(m, opts) : opts.ask ? shortOfferView(opts.ask) : old ? offerView(old, offer.state()) : '');
    select('#e-first')?.classList.toggle('stays', Boolean(opts.hearing));
    keepInOrder();
  }
  /** The pressed button is gone with its question: the focus goes to the first button that is there. */
  const focusOn = (...names) => {
    if (document.activeElement !== document.body && document.activeElement !== null) return;
    names.map((n) => select(`[data-first="${n}"]`)).find(Boolean)?.focus({ preventScroll: true });
  };
  const firstButton = () => { const q = model()?.questions[0]; return q ? [`keep:${q.kind}`, `cut:${q.kind}`] : []; };

  /** Sends an answer. `result`: what the slip says of it with an Undo; a plain sentence for one line, which only the screen reader hears. */
  async function answer(commands, result) {
    if (busy || !commands.length) return;
    busy = true; confirm = false; lost = 0;
    drawSlip();
    let saved = false;
    try {
      await send(commands, () => { saved = true; askOpen = null; tellOpen = null; done = typeof result === 'string' ? null : { ...result, rev: state().s.draft.rev }; });
    } finally {
      busy = false;
      going = null;
    }
    draw();
    if (saved) say(typeof result === 'string' ? result : `${doneText(done)} ${fmt(F.nowSay, { now: lengthSaid(state().clock) })}`);
    return saved;
  }
  const pieces = (ks) => { const { doc } = state(); return ks.map((k) => doc.lines[k]).filter((l) => l?.words.length).map((l) => ({ id: l.id, from: doc.words[l.words[0]].start, to: doc.words[l.words.at(-1)].end })); };
  const hear = createHear({ player, select, find, say: (t) => say(t), draw: () => drawSlip(), drawText, signal,
    /** The line this one says again, when it stands in the video. */
    like(id) {
      const { s, doc, clock } = state();
      const other = s.pkg.takePlan.marks?.find((m) => m.lineId === id)?.like;
      const line = doc.lines.find((l) => l.id === other && l.kind === 'kept');
      return line ? { text: textOf(doc, line), time: clockText(lineTime(doc, clock, line)), piece: pieces([line.k])[0] } : null;
    },
    ended(h, all) {
      if (h.kind !== 'one') heard({ kind: h.kind, lines: h.pieces.length, heard: heardLines(h).length, kept: h.kept.length, seconds: Math.round(h.seconds.reduce((n, s) => n + s, 0)), ended: all });
      // The slip was held in view while it played: what happened, and its Undo, must be seen where he is now.
      const show = () => { if (h.kind !== 'one') select('#e-first')?.scrollIntoView?.({ block: 'nearest' }); };
      const open = model()?.questions.find((q) => q.kind === h.kind)?.ids;
      const { drop, keep } = all && open ? answerOf(h, open) : { drop: [], keep: [] };
      if (drop.length + keep.length) { asked(answerCommands({ drop, keep }), { kind: h.kind, cut: drop.length, kept: keep.length }).then(show); return; }
      if (h.kind === 'out') drawText();
      drawSlip();
      show();
      focusOn(`hear:${h.kind}`, ...firstButton());
    } });
  const asked = async (commands, result) => { await answer(commands, result); focusOn('undo', ...firstButton()); };
  /** One line, answered in the text: the text must not move, so the slip says nothing more. */
  async function one(k, decision, text) {
    const line = state().doc.lines[k];
    if (!line) return;
    await answer(answerCommands({ [decision]: [line.id] }), text);
    const place = model()?.scissors.find((p) => p.lines.some((l) => l.id === line.id));
    if (document.activeElement === document.body) (place ? select(`[data-first="open:${place.key}"]`) : select(`.ln[data-line="${state().doc.lines.find((l) => l.id === line.id)?.k}"] :is([data-goline], [data-first])`))?.focus({ preventScroll: true });
  }
  const told = (which) => { const [k, n] = which.split('.').map(Number); return { line: state().doc.lines[k], telling: model()?.tellings[k]?.others.find((o) => o.n === n) }; };
  /** Another telling, heard where it would stand: the end of the sentence before, it, and the start of the one after. */
  function hearTold(which) {
    const { line, telling } = told(which);
    if (!telling) return;
    const { doc } = state();
    const kept = doc.lines.filter((l) => l.kind === 'kept');
    const at = kept.indexOf(line);
    const [before, after] = [kept[at - 1], kept[at + 1]].map((l) => (l ? pieces([l.k])[0] : null));
    const words = telling.words.map((i) => doc.words[i]);
    player.begin();
    hear.start('one', [
      ...(before ? [{ ...before, from: Math.max(before.from, before.to - AROUND) }] : []),
      { id: line.id, from: words[0].start, to: words.at(-1).end },
      ...(after ? [{ ...after, to: Math.min(after.to, after.from + AROUND) }] : []),
    ].map((p) => ({ ...p, rate: 1 })));
  }
  async function useTold(which) {
    const { line, telling } = told(which);
    if (!telling) return;
    await answer(tellingCommands(state().doc, line, telling), F.usedSay);
    const k = state().doc.lines.find((l) => l.id === line.id)?.k;
    if (document.activeElement === document.body) select(`[data-first="tell:${k}"]`)?.focus({ preventScroll: true });
  }
  function put(kind, decision) {
    const q = model()?.questions.find((x) => x.kind === kind);
    if (!q) return undefined;
    return asked(answerCommands({ [decision]: q.ids }), { kind, ...(decision === 'drop' ? { cut: q.n, kept: 0 } : { cut: 0, kept: q.n }) });
  }
  /** The other version, in one request; its press comes first, so nothing that plays or is asked is in its way. */
  function choose(which) {
    const { versions } = model() ?? {};
    if (!versions?.open || versions.open === which || state().s.draft.stale) return undefined;
    if (hear.on()) hear.stop();
    const { takePlan } = state().s.pkg;
    if (which === 'short') going = { ...takePlan, short: { ...takePlan.short, cut: versions.ids.map((lineId) => ({ lineId })) } };
    return asked(versionCommands(versions), { version: which, n: versions.ids.length });
  }
  const PRESSES = {
    compare: () => {
      const m = model();
      if (!m?.versions?.open || state().s.draft.stale || hear.on()) return;
      const { doc } = state();
      const plan = read.plan;
      player.stop(); // behind the window he could not stop it
      comparison = { doc, plan, close: compareCuts(doc, plan, m, signal, PRESSES.see) };
    },
    version: choose,
    make: (how) => offer.press(how === 'ai'),
    hear: (kind) => {
      if (hearing() !== 'on') return;
      if (kind !== 'out') showAll();
      const doc = state().doc;
      const ids = kind === 'out' ? null : model().questions.find((q) => q.kind === kind)?.ids ?? [];
      player.begin();
      hear.start(kind === 'fact' ? 'one' : kind, pieces(ids ? doc.lines.filter((l) => ids.includes(l.id)).map((l) => l.k) : model().out.ks));
      focusOn('pause');
    },
    one: (k) => { if (hearing() === 'on') { player.begin(); hear.start('one', pieces([Number(k)])); } },
    told: hearTold,
    use: useTold,
    tell: (k) => { tellOpen = tellOpen === Number(k) ? null : Number(k); drawText(); },
    pause: () => hear.on() && hear.pause(),
    next: () => hear.on() && hear.next(),
    stop: () => hear.on() && hear.stop(),
    keepit: () => hear.keeps() && hear.keep(),
    like: () => hear.keeps() && hear.like(),
    cut: (kind) => put(kind, 'drop'),
    keep: (kind) => put(kind, 'keep'),
    undo: async () => { await undo(); focusOn(...firstButton()); },
    cut1: (k) => one(k, 'drop', F.cutSay),
    keep1: (k) => one(k, 'keep', state().doc.lines[k]?.missed ? F.missedSay : F.keepSay),
    back: (k) => one(k, 'keep', F.backSay),
    ask: (k) => { askOpen = askOpen === Number(k) ? null : Number(k); drawText(); },
    open: (key) => {
      const place = model()?.scissors.find((p) => p.key === Number(key));
      if (!place) return;
      const ids = place.lines.map((l) => l.id);
      const isOpen = ids.some((id) => opened.has(id));
      opened = new Set([...[...opened].filter((id) => !ids.includes(id)), ...(isOpen ? [] : ids)]);
      drawText();
    },
    /** To the line the note is about: in the text, or among what is out. */
    see: (id) => {
      const line = state().doc.lines.find((l) => l.id === id);
      if (!line) return;
      showAll(); // the tabs with only cuts, inserts or effects do not show it
      const middle = (el) => el?.scrollIntoView?.({ block: 'center' });
      if (line.kind === 'kept') { openSentence(line.k); return middle(select(`.ln[data-line="${line.k}"]`)); }
      opened = new Set([...opened, id]);
      drawText();
      const there = select(`[data-lineid="${id}"]`);
      middle(there);
      there?.querySelector?.('button')?.focus({ preventScroll: true });
    },
    all: (what) => {
      if (what === 'yes') return asked(everythingBack(state().s.pkg.takePlan), { all: true });
      confirm = what === 'ask';
      if (confirm) closeMore();
      draw(); // the head too: one black button at a time
      select(confirm ? '[data-first="all:keep-cancel"]' : '#e-more')?.focus();
      return undefined;
    },
  };

  return Object.freeze({
    model, asking, hearing,
    /** Whether a question has the black button. */
    black: () => asking() || confirm, draw: drawSlip, hear,
    /** What the text shows of it (doc.view.js `first`). */
    text() {
      const m = model();
      if (!m) return null;
      const locked = state().s.draft.stale;
      return {
        locked, hear: hearing(),
        scissors: m.scissors.map((p) => ({ ...p, open: p.lines.some((l) => opened.has(l.id) || (hear.slip()?.cuts === false && l.id === hear.current())) })),
        asks: locked ? {} : Object.fromEntries(Object.entries(m.asks).map(([k, kind]) => [k, { kind, open: askOpen === Number(k), hear: hearing() }])),
        tellings: locked ? {} : Object.fromEntries(Object.entries(m.tellings).map(([k, x]) => [k, { ...x, open: tellOpen === Number(k), hear: hearing() }])),
      };
    },
    /** The entry in More, while there is something to put back. */
    entry: () => { const m = model(); return m && !state().s.draft.stale && (m.out.n || Object.keys(m.asks).length) ? everythingButton() : ''; },
    /** "Made from 3 takes.", for the line under the heading. */
    from() {
      const m = model();
      if (!m) return '';
      const from = m.takes === 1 ? F.fromOne : fmt(F.from, { n: m.takes });
      return asking() ? from : `${from} ${STRINGS.edit.howTo}`; // how to cut a word can wait for the answers
    },
    /** The draft is another one: how many asked lines lost their question because their words changed. */
    changed(before, after) { const n = lostMarks(before, after); if (n) lost = n; },
    /** A press on the slip: true when it was one. */
    click(d) {
      if (!d.first) return false;
      const [what, ...which] = d.first.split(':');
      if (!busy) PRESSES[what]?.(which.join(':')); // the id of a line has a colon too
      return true;
    },
    key(ev) {
      const typing = ev.target?.closest?.('input, textarea, select, [contenteditable="true"]');
      const act = ev.key === 'Escape' && confirm ? () => PRESSES.all('no')
        : ev.key === 'Escape' && hear.on() ? () => hear.stop()
          : (ev.key === 'k' || ev.key === 'K') && !typing && !ev.ctrlKey && !ev.metaKey && !ev.repeat && hear.keeps() ? () => hear.keep() : null;
      if (!act) return false;
      ev.preventDefault();
      act();
      return true;
    },
  });
}
