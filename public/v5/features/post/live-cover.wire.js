// How the Post screen puts a new cover on a live post: his press reads which cover would go (never before it), the question shows that picture,
// and only its yes sends it. It is public at once. $, here(), state(), load() as in decide.wire.js; blocked() = something else is on its way.
import { fmt } from '../../strings/en.js';
import { CHECK_POST } from '../../strings/en.check-post.js';
import { afterPost } from '../../strings/en.after-post.js';
import { postExtra } from '../../strings/en.post-extra.js';
import { focusInPlace } from '../../core/focus-in-place.js';
import { afterWhy, isLost } from './after-post.model.js';
import { createAsk } from './ask.flow.js';
import { coverPosts, coverToSend } from './live-cover.model.js';
import { liveCoverView } from './live-cover.view.js';

const T = CHECK_POST.live;
const W = postExtra.catchUp;
const MINUTE_MS = 60_000; // the server takes one cover a minute for a post
const POINTS = /quota|points/i;

/**
 * What a failed send means. The request waits for the platform itself, so an error on the laptop's side can come after the platform took the
 * cover: only a refusal (4xx) says that nothing changed. An error without a status counts as "no answer" (core/write-guard.js).
 */
function failure(err, item) {
  if (isLost(err) || !(err?.status < 500)) return Object.assign(new Error(''), { status: 0 });
  const why = afterWhy(err);
  return new Error(item.platform === 'youtube' && POINTS.test(why) ? `${why} ${T.points}` : why);
}

export function createLiveCoverWire({ api, $, here, state, load, blocked = () => false, ended = () => {}, pick = () => {}, now = () => Date.now() }) {
  let turn = 0; // the newest reading wins; anything else he presses ends it
  let reading = false;
  let drawn = '';
  let from = null; // the post whose question sent him to choose another cover
  let sentAt = {}; // post id -> when a cover last went, or may have gone, from this page

  const posts = () => coverPosts(state().raw?.detail, state().data?.states);
  const held = () => {
    const { ops, settings } = state().raw ?? {};
    if (ops?.emergencyStop || ops?.paused?.publishing) return T.paused;
    return settings?.publishing?.mode === 'export_only' ? T.exportOnly : '';
  };

  const ask = createAsk({
    send: (item) => {
      const went = () => { sentAt = { ...sentAt, [item.id]: now() }; };
      return api('POST', `/api/posts/${encodeURIComponent(item.id)}/cover`, { cover: item.choice })
        .then(went, (err) => { const told = failure(err, item); if (told.status === 0) went(); throw told; });
    },
    reload: () => load(),
    words: (item) => ({ done: fmt(T.done, item), refused: fmt(T.refused, item), lost: fmt(T.lost, item), noRefresh: afterPost.savedNoRefresh }),
    blocked,
    onChange: (s) => { if (!here()) return; draw(); say(s.said, s.bad); applyFocus(s); if (!s.busy) ended(); },
  });

  function draw() {
    const el = $('#p-live');
    const next = String(liveCoverView({ posts: posts(), ...ask.state() }));
    if (!el || next === drawn) return; // unchanged: the focus stays where it is
    el.innerHTML = next;
    drawn = next;
    if (ask.state().busy) focusInPlace(el.querySelector('[data-live="go"]')); // the pressed button was redrawn
  }

  function say(text, bad = false) {
    const el = $('#p-live-say');
    if (!el) return;
    el.className = bad ? 'say bad' : 'say';
    if (el.textContent !== text) el.textContent = text;
  }

  const opener = (id) => $('#p-live')?.querySelector(`[data-live="open"][data-post="${id}"]`);
  function applyFocus({ focus, opener: from }) {
    const target = focus === 'safe' ? $('#p-live')?.querySelector('[data-live="no"]') : focus === 'opener' ? opener(from.id) : focus === 'status' ? $('#p-live-say') : null;
    if (target) focusInPlace(target);
  }

  /** "Put a new cover on it": which cover is it? Then the question, or one sentence why there is none. */
  async function open(post) {
    if (!post || reading || blocked()) return;
    if (ask.state().asking) { ask.press(post); return; } // the question is open: the focus goes to its safe button
    const wait = held() || (now() - (sentAt[post.id] ?? -MINUTE_MS) < MINUTE_MS ? fmt(T.wait, post) : '');
    if (wait) { say(wait, true); return; }
    turn += 1;
    const mine = turn;
    reading = true;
    say(T.reading);
    const rows = await api('GET', '/api/posts').catch(() => null);
    if (mine !== turn || !here()) return;
    reading = false;
    const item = coverToSend(rows, post);
    if (item) ask.press(item);
    else say(item === undefined ? T.unread : post.current ? T.none : fmt(T.noneOld, post), true);
  }

  /** He pressed something else: no question, no late answer, and the last sentence has been read. */
  function leave() {
    turn += 1;
    reading = false;
    if (ask.state().busy) return;
    ask.leave();
    say('');
  }

  /** A click on a button with data-live. */
  function onClick(t) {
    const kind = t.dataset.live;
    if (kind === 'no') return ask.cancel();
    if (kind === 'go') return ask.confirm();
    if (kind === 'pick') { from = ask.state().asking?.id; leave(); return pick(); }
    return open(posts().find((p) => p.id === t.dataset.post));
  }

  /** Escape inside the open question closes it, as Keep does. true = handled. */
  function onKey(ev) {
    if (ev?.key !== 'Escape' || !ev.target?.closest?.('.live-ask') || !ask.state().asking || ask.state().busy) return false;
    ask.cancel();
    ev.preventDefault();
    return true;
  }

  /** He chose another cover while everything is posted: the live post still has its old one. Back to the button he came from, or the first one. */
  function chosen() {
    say(T.chosen);
    const able = posts().filter((p) => p.current);
    const back = able.find((p) => p.id === from) ?? able[0];
    if (back) opener(back.id)?.focus();
  }

  /** The screen read the posts by itself: an open question stays while its post can still take a cover. */
  function afterLook() {
    const about = ask.state().asking;
    if (about && !posts().some((p) => p.id === about.id)) ask.drop(W.changed);
    draw();
  }

  return Object.freeze({ afterLoad: () => { ask.leave(); draw(); }, afterLook, onClick, onKey, leave, chosen, offered: () => posts().some((p) => p.current), busy: () => ask.state().busy });
}
