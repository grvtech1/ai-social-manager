// UI3 D1c: how the Post screen uses the Facebook cut's OK. $, here(), state(), load() as in decide.wire.js; blocked() = something else
// is on its way; onAnswer() = the route shows the row this stands in, before the sentence about the answer. The phone is known from state().canWrite === false, as for the after-Post buttons.
import { afterPost } from '../../strings/en.after-post.js';
import { postExtra } from '../../strings/en.post-extra.js';
import { focusInPlace } from '../../core/focus-in-place.js';
import { createAsk } from './ask.flow.js';
import { fbCut } from './fb-cut.model.js';
import { fbCutView, fbActsView } from './fb-cut.view.js';

const W = postExtra.fbCut;

export function createFbCutWire({ id, api, $, here, state, load, blocked = () => false, ended = () => {}, onAnswer = () => {} }) {
  let confirmed = false; // his OK was taken and the video was not read since: the box does not stay
  let player = '';
  let acts = '';
  const phone = () => state().canWrite === false;
  const cut = () => (confirmed ? null : fbCut(state().raw?.detail));
  const url = () => cut()?.url ?? '';
  const sameCut = (a, b) => a?.renderId === b?.renderId && a?.madeAt === b?.madeAt;

  const ask = createAsk({
    send: ({ renderId, madeAt }) => api('POST', `/api/content/${encodeURIComponent(id)}/fb-version/ok`, { renderId, madeAt }).then(() => { confirmed = true; }),
    reload: () => load(),
    words: () => ({ done: W.done, refused: W.refused, lost: W.lost, noRefresh: afterPost.savedNoRefresh }),
    blocked,
    onChange: (s) => { if (!here()) return; if (s.focus === 'status') onAnswer(); draw(); say(s); applyFocus(s); if (!s.busy) ended(); },
  });

  /** Each part is redrawn only when it changes: the video keeps its place, the focus stays. */
  function draw() {
    const box = $('#p-fbcut');
    if (!box) return;
    const nextPlayer = String(fbCutView(url()));
    if (nextPlayer !== player) { box.innerHTML = nextPlayer; player = nextPlayer; acts = ''; }
    const el = url() ? $('#p-fbcut-acts') : null;
    const nextActs = el ? String(fbActsView(ask.state(), { phone: phone() })) : '';
    if (!el || nextActs === acts) return;
    el.innerHTML = nextActs;
    acts = nextActs;
    if (ask.state().busy) focusInPlace(el.querySelector('[data-fbok="go"]')); // the pressed button was redrawn
  }

  function say({ said, bad }) {
    const el = $('#p-fb-say');
    if (!el || el.textContent === said) return;
    el.className = bad ? 'say bad' : 'say';
    el.textContent = said;
  }

  function applyFocus({ focus }) {
    const kind = { safe: 'no', opener: 'open' }[focus];
    const target = kind ? $('#p-fbcut-acts')?.querySelector(`[data-fbok="${kind}"]`) : focus === 'status' ? $('#p-fb-say') : null;
    if (target) focusInPlace(target);
  }

  /** The screen read the video again: what the server says counts. */
  function afterLoad() {
    confirmed = false;
    if (!here()) return;
    if (ask.state().asking && !ask.state().busy && !sameCut(ask.state().asking, cut())) ask.drop(W.changed);
    draw();
  }

  /** A click on a button with data-fbok. */
  function onClick(t) {
    const kind = t.dataset.fbok;
    if (kind === 'no') return ask.cancel();
    if (phone() || !url()) return undefined;
    return kind === 'go' ? ask.confirm() : ask.press(cut());
  }

  /** Escape inside the open question closes it, as Cancel does. true = handled. */
  function onKey(ev) {
    if (ev?.key !== 'Escape' || !ev.target?.closest?.('.fb-ask') || !ask.state().asking || ask.state().busy) return false;
    ask.cancel();
    ev.preventDefault();
    return true;
  }

  return Object.freeze({ afterLoad, onClick, onKey, busy: () => ask.state().busy });
}
