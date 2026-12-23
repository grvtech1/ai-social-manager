// UI3 D1c: how the Post screen uses "Post it now". The offers are read after each reading of the video; a key is sent only from the
// question's yes button, and only once from this screen. $, here(), state(), load() as in decide.wire.js; blocked() = something else is on its way.
import { fmt, STRINGS } from '../../strings/en.js';
import { afterPost } from '../../strings/en.after-post.js';
import { postExtra } from '../../strings/en.post-extra.js';
import { focusInPlace } from '../../core/focus-in-place.js';
import { createAsk } from './ask.flow.js';
import { offersFor, hasMissed } from './catch-up.model.js';
import { catchUpView } from './catch-up.view.js';

const W = postExtra.catchUp;
const enc = encodeURIComponent;

export function createCatchUpWire({ id, api, $, here, state, load, blocked = () => false, ended = () => {}, onOffers = () => {} }) {
  let answer = null; // the last catch-up answer as it came
  let sent = new Set(); // keys sent from this screen: never again
  let turn = 0; // the newest reading wins
  let drawn = '';
  let told = ''; // the offered posts the states panel was last told about

  // Export only: the publisher refuses the send, so a press would only use the offer up.
  const cannotSend = () => !state().data || state().raw?.settings?.publishing?.mode === 'export_only';
  const shown = () => (cannotSend() ? [] : offersFor(answer, { contentId: id, states: state().data.states, rows: state().rows }).filter((o) => !sent.has(o.key)));
  /** The posts with "Post it now", the one whose key is on its way too: the states panel shows no Try again for them. */
  const offered = () => [...shown(), ...(ask.state().busy ? [ask.state().asking] : [])].map((o) => o.postId);
  const sync = () => {
    const now = offered().join();
    if (now === told) return;
    told = now;
    onOffers();
  };
  const held = () => {
    const ops = state().raw?.ops;
    return { paused: Boolean(ops?.emergencyStop || ops?.paused?.publishing) };
  };

  const ask = createAsk({
    send: (offer) => { sent = new Set([...sent, offer.key]); return api('POST', `/api/posts/${enc(offer.postId)}/catch-up`, { key: offer.key }); },
    reload: () => load(),
    words: (offer) => ({ done: fmt(W.done, { name: STRINGS.post.platform[offer.platform] }), refused: W.refused, lost: W.lost, noRefresh: afterPost.savedNoRefresh }),
    blocked,
    onChange: (s) => { if (!here()) return; draw(); say(s); applyFocus(s); if (!s.busy) ended(); },
  });

  function draw() {
    sync();
    const el = $('#p-catch');
    if (!el) return;
    const next = String(catchUpView(shown(), ask.state(), held()));
    if (next === drawn) return; // unchanged: the focus stays where it is
    el.innerHTML = next;
    drawn = next;
    if (ask.state().busy) focusInPlace(el.querySelector('[data-catch="go"]')); // the pressed button was redrawn
  }

  function say({ said, bad }) {
    const el = $('#p-catch-say');
    if (!el || el.textContent === said) return;
    el.className = bad ? 'say bad' : 'say';
    el.textContent = said;
  }

  function applyFocus({ focus, opener }) {
    const box = $('#p-catch');
    const target = focus === 'safe' ? box?.querySelector('[data-catch="no"]')
      : focus === 'opener' ? box?.querySelector(`[data-catch="open"][data-platform="${opener.platform}"]`)
        : focus === 'status' ? $('#p-catch-say') : null;
    if (target) focusInPlace(target);
  }

  const stillOffered = () => shown().some((o) => o.key === ask.state().asking?.key);

  /** The screen read the video again: ask for the offers, only when a post was missed. A failed read is no offer. */
  async function afterLoad() {
    turn += 1;
    const mine = turn;
    draw();
    const missed = hasMissed(state().data.states);
    const got = missed ? await api('GET', `/api/content/${enc(id)}/catch-up`).catch(() => null) : null;
    if (mine !== turn || !here()) return;
    answer = got;
    if (ask.state().asking && !ask.state().busy && !stillOffered()) ask.drop(missed && !Array.isArray(got?.offers) ? W.unread : W.changed);
    draw();
  }

  /** A click on a button with data-catch. */
  function onClick(t) {
    const kind = t.dataset.catch;
    if (kind === 'no') return ask.cancel();
    if (kind === 'go') return stillOffered() ? ask.confirm() : undefined;
    return ask.press(shown().find((o) => o.platform === t.dataset.platform));
  }

  /** Escape inside the open question closes it, as Cancel does. true = handled. */
  function onKey(ev) {
    if (ev?.key !== 'Escape' || !ev.target?.closest?.('.catch-ask') || !ask.state().asking || ask.state().busy) return false;
    ask.cancel();
    ev.preventDefault();
    return true;
  }

  return Object.freeze({ afterLoad, onClick, onKey, offered, leave: ask.leave, busy: () => ask.state().busy });
}
