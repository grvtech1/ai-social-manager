// App v5 Comments: the screen's state, without a DOM. Reads the server, keeps the chosen comment, and follows what the send flow says.
// What he can do is in comments.actions.js. Tests drive it with a stand-in server and a clock moved by hand.
import { buildBoard, splitLater, shownItems, chosen, nextAfter, neighbour, TRAY_STEP, plain } from './comments.model.js';
import { readLater, saveLater } from './later.store.js';
import { actionsFor } from './comments.actions.js';
import { compareFor } from './compare.flow.js';
import { fmt } from '../../strings/en.js';
import { COM } from '../../strings/en.comments.js';

const soft = (promise, fallback) => promise.then((v) => v ?? fallback, () => fallback);

/**
 * deps: api (createCommentsApi), session (createSession), clock, storage (for Later), videos() (the shared app data, for covers),
 * copy(text) -> Promise<boolean>, onChange(), say(sentence).
 */
const SETTLE_MS = 1_000;

export function createController({ api, session, clock, storage, videos = () => [], copy = async () => false, onChange = () => {}, say = () => {}, view = {} }) {
  let alive = true;
  let turn = 0; // the newest reading wins
  const state = {
    status: 'loading', error: '', rows: [], posts: [], accounts: null, count: null, fetchOn: true,
    cat: view.cat ?? 'all', id: view.id ?? null, open: Boolean(view.id), limit: TRAY_STEP, settleUntil: 0,
    later: readLater(storage), hidden: new Set(), drafting: session.drafting, busy: new Set(), ready: new Map(),
    aside: null, asideOpen: false, ignored: null,
    strip: null, looking: false, lookNote: '', compare: null,
  };
  if (session.cache.last) Object.assign(state, session.cache.last, { status: 'ready' });

  // Once a list has come from the server, the comment on the sheet is pinned: a later list never puts another one under him.
  let fresh = false;
  /** He moved on: a note that only told him something goes; one that offers Undo, Show or a link stays. */
  const forget = () => { const s = state.strip; if (s && !s.undo && !s.show && !s.link) state.strip = null; };
  const paint = () => {
    if (!alive) return;
    if (fresh) state.id = look().item?.id ?? state.id;
    onChange();
  };
  /** The desk moved on by itself: a press that was meant for the comment before must not act on the next one. */
  const settle = () => { state.settleUntil = clock.now() + SETTLE_MS; };

  function overlay(item) {
    const lost = session.uncertain.get(item.id);
    if (!lost) return session.notes.has(item.id) && item.sendState !== 'check' ? Object.freeze({ ...item, sendState: 'again' }) : item;
    return Object.freeze({ ...item, sendState: 'check', lostAnswer: !lost.reason, checkText: lost.reason, lastSendJobId: lost.lastJobId ?? item.lastSendJobId });
  }

  /** The board as he sees it now. */
  function look() {
    const board = buildBoard({ rows: state.rows, posts: state.posts, videos: videos(), now: clock.now() });
    const items = board.items.filter((i) => !state.hidden.has(i.id)).map(overlay);
    const parts = splitLater(items, state.later);
    const shown = shownItems(parts, state.cat);
    return { parts, shown, onWay: board.onWay, held: board.held, item: chosen(shown, state.id) };
  }

  // A step that can be undone has its own place: what a later send has to say never takes its Undo away.
  const note = (text, more = {}) => {
    const made = text ? Object.freeze({ text, undo: null, show: null, link: null, ...more }) : null;
    if (made?.undo) state.aside = made;
    state.strip = made?.undo ? null : made;
    if (text) say(text);
  };

  /** `id` leaves the pile: the next one comes up by itself. */
  function leavePile(id) {
    const { shown, item } = look();
    if (item?.id === id) state.id = nextAfter(shown, id);
    state.hidden.add(id);
    if (!look().item) state.open = false;
  }
  const comeBack = (id) => { state.hidden.delete(id); };

  async function read({ quiet = false } = {}) {
    const mine = ++turn;
    const before = state.status === 'ready' ? look().item : null;
    try {
      const [rows, posts, accounts, count, settings] = await Promise.all([
        api.list(), soft(api.posts(), []), soft(api.accounts(), null), soft(api.count(), null), soft(api.settings(), null),
      ]);
      if (!alive || mine !== turn) return;
      if (!Array.isArray(rows)) throw new Error('The answer was not understood.');
      if (before) state.id ??= before.id;
      fresh = true;
      Object.assign(state, {
        status: 'ready', error: '', rows, posts: Array.isArray(posts) ? posts : [], accounts, count,
        fetchOn: settings?.settings?.community?.fetchComments !== false,
      });
      session.cache.last = { rows: state.rows, posts: state.posts, accounts: state.accounts, count: state.count, fetchOn: state.fetchOn };
      // The server's own word settles a doubtful send: on its way, gone, or marked to be checked.
      for (const id of session.uncertain.keys()) {
        const row = rows.find((r) => r.id === id);
        if (!row || row.sendJob || row.needsCheck) session.uncertain.delete(id);
      }
      // A hidden one the server no longer lists is done with.
      for (const id of state.hidden) if (!rows.some((r) => r.id === id)) state.hidden.delete(id);
      if (before && look().item?.id !== before.id) settle();
      if (quiet && before && !state.busy.has(before.id) && !session.flow.state(before.id) && !look().parts.pile.concat(look().parts.later).some((i) => i.id === before.id)) {
        note(COM.said.gone);
      }
    } catch (err) {
      if (!alive || mine !== turn) return;
      if (quiet && state.status === 'ready') return; // what is on screen stays; the next look tries again
      state.status = 'failed';
      state.error = String(err?.message ?? err);
    }
    paint();
  }

  // ---- what the send flow says (also while this screen was closed) ----
  function onSend(event) {
    const { type, id, item, text, reason, lastJobId } = event;
    const who = { name: item.author };
    const problem = (words, extra) => {
      comeBack(id);
      session.drafts.set(id, text);
      note(words, { show: id, ...extra });
    };
    switch (type) {
      case 'waiting': state.strip = null; say(fmt(COM.wait.said, { n: 8 })); break;
      case 'undone': note(fmt(COM.said.undone, who)); break;
      case 'asleep': problem(fmt(COM.said.asleep, who)); break;
      case 'sending':
        session.notes.delete(id);
        if (look().item?.id === id) settle();
        leavePile(id);
        note(fmt(COM.said.sendStarted, who));
        break;
      case 'queued': read({ quiet: true }); return;
      case 'sent': session.drafts.delete(id); session.uncertain.delete(id); note(fmt(COM.said.sent, who)); read({ quiet: true }); break;
      // Neither is over: whatever the server lists next for it (held, or back in the pile after a failure) must be seen.
      case 'held': comeBack(id); note(fmt(COM.said.held, who)); read({ quiet: true }); break;
      case 'slow': comeBack(id); note(fmt(COM.said.slow, who)); read({ quiet: true }); break;
      case 'answered': session.drafts.delete(id); note(fmt(COM.said.answered, who)); read({ quiet: true }); break;
      case 'notSent': {
        const why = reason ? `${plain(reason).replace(/[.!?]+$/, '')}.` : '';
        session.notes.set(id, why);
        problem(fmt(why ? COM.said.notSent : COM.said.nothing, { ...who, why }));
        read({ quiet: true });
        break;
      }
      case 'lostSave': problem(fmt(COM.said.lostSave, who)); read({ quiet: true }); break;
      case 'uncertain': case 'check':
        session.uncertain.set(id, { reason: type === 'check' ? reason : '', lastJobId: lastJobId ?? null });
        problem(fmt(COM.said.checkFirst, who));
        read({ quiet: true });
        break;
      default: return;
    }
    paint();
  }

  const stopListening = session.listen(onSend);
  // A reply still being written from before he went away: read again when it lands.
  for (const run of session.draftRuns.values()) run.then(() => { if (alive) read({ quiet: true }); });
  const patchRow = (id, fields) => { state.rows = state.rows.map((r) => (r.id === id ? { ...r, ...fields } : r)); };
  const ctx = Object.freeze({ api, session, clock, state, look, note, paint, leavePile, comeBack, patchRow, read, copy, say, alive: () => alive, saveLater: (ids) => { state.later = saveLater(storage, ids); } });

  return Object.freeze({
    state,
    look,
    load: () => { if (!session.cache.last) state.status = 'loading'; paint(); return read(); },
    refresh: () => read({ quiet: true }),
    ...actionsFor(ctx),
    ...compareFor(ctx),
    select(id) { forget(); Object.assign(state, { id, open: true, compare: state.compare?.id === id ? state.compare : null }); paint(); },
    closeSheet() { state.open = false; paint(); },
    move(step) {
      const { shown, item } = look();
      const id = neighbour(shown, item?.id ?? null, step);
      if (!id) return;
      forget();
      state.id = id;
      if (state.compare?.id !== id) state.compare = null;
      if (shown.findIndex((i) => i.id === id) >= state.limit) state.limit += TRAY_STEP;
      paint();
    },
    setCat(cat) { Object.assign(state, { cat, id: null, open: false, limit: TRAY_STEP }); paint(); },
    showMore() { state.limit += TRAY_STEP; paint(); },
    /** A note's "show it": back to that comment, in whatever group. */
    show(id) { Object.assign(state, { cat: state.later.includes(id) ? 'later' : 'all', id, open: true, strip: null }); paint(); },
    closeNote(which) { if (which === 'aside') state.aside = null; else state.strip = null; paint(); },
    isStandard: (item) => session.standard.has(item.id) || (item.standardDraft && (session.drafts.get(item.id) ?? item.draft) === item.draft),
    mayLeave: () => session.mayLeave(paint),
    answerLeave: (go) => session.answerLeave(go),
    destroy() {
      alive = false;
      stopListening();
    },
  });
}
