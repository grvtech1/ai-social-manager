// How the Post screen makes a square or a wide copy: read when he opens the part, made by one press, then a look every 5 s while it is being made.
// $, here(), state() as in decide.wire.js. Nothing here touches a post, the approval or the video itself.
import { fmt } from '../../strings/en.js';
import { CHECK_POST } from '../../strings/en.check-post.js';
import { afterWhy, isLost } from './after-post.model.js';
import { shapesApi } from './shapes.api.js';
import { makeBody, shapesModel } from './shapes.model.js';
import { newsOf, shapesView } from './shapes.view.js';
import { stoppedLine } from './decide.wire.js';

const T = CHECK_POST.shapes;
const LOOK_MS = 5000;
const LOOKS = 120; // ten minutes, then he looks again himself
const TIMERS = Object.freeze({ set: (fn, ms) => setTimeout(fn, ms), clear: (handle) => clearTimeout(handle) });

export function createShapesWire({ id, api, $, here, state, allow, restore = () => {}, signal, timers = TIMERS }) {
  const calls = shapesApi(api, id);
  let answer = null; // the last one as it came
  let shown = null; // the model on the page
  let asking = false; // a press of Make is on its way
  let drawn = '';
  let timer = null;
  let looks = 0;
  let turn = 0;
  let wired = false;

  const part = () => $('#p-shapes');
  function say(text, bad = false) {
    const el = $('#p-shapes-say');
    el.className = bad ? 'say bad' : 'say';
    if (el.textContent !== text) el.textContent = text;
  }
  function draw() {
    const next = String(shapesView(shown, { laptop: state().canWrite !== false, asking }));
    if (next === drawn) return; // unchanged: the focus stays where it is
    const body = $('#p-shapes-body');
    const held = body.ownerDocument?.activeElement?.dataset?.shape; // a look while he stands on the other button
    body.innerHTML = next;
    drawn = next;
    if (held) body.querySelector(`[data-shape="${held}"]`)?.focus({ preventScroll: true });
  }

  /** Reads what there is. A failed look while a copy is being made is no news: the next look tells. */
  async function read() {
    timers.clear(timer);
    turn += 1;
    const mine = turn;
    const got = await calls.read().catch(() => null);
    if (mine !== turn || !here()) return false;
    if (got) {
      const before = shown;
      answer = got;
      shown = shapesModel(got, { title: state().data.title, words: T.names });
      draw();
      const news = newsOf(before, shown);
      if (news.text) say(news.text, news.bad);
    }
    if (shown?.busy && part().open) again();
    return Boolean(got);
  }
  function again() {
    looks += 1;
    if (looks > LOOKS) { say(T.slow); return; }
    timer = timers.set(read, LOOK_MS);
  }

  async function open() {
    looks = 0;
    if (!answer) say(T.reading);
    const got = await read();
    if (!here()) return;
    if (!got && !answer) say(T.unread, true);
    else if ($('#p-shapes-say').textContent === T.reading) say('');
  }

  /** A press of Make or Try again: once, then what the laptop has is read. */
  async function make(shape) {
    if (asking || !shown?.canMake || !allow(`shape:${shape}`)) return;
    asking = true;
    looks = 0;
    draw();
    const error = await calls.make(makeBody(answer, shape)).then(() => null, (err) => err);
    if (!here()) return;
    asking = false;
    const got = await read();
    if (!here()) return;
    draw();
    if (!got && !error) again(); // started, but not seen yet
    if (error) say(isLost(error) ? T.lost : fmt(T.refused, { why: afterWhy(error) }), true);
    else say(shown.rows.find((r) => r.shape === shape).state === 'ready' ? fmt(T.ready, { name: T.names[shape] }) : T.started);
    restore('#p-shapes-say');
  }

  /** The page read the video again: the part is there only for a finished video, and an open one is read again. */
  function afterLoad() {
    const el = part();
    el.hidden = !state().data.renderId || !state().data.videoUrl || Boolean(stoppedLine(state().raw?.detail));
    if (!wired) {
      wired = true;
      el.addEventListener('toggle', () => { if (el.open) open(); else timers.clear(timer); }, { signal });
    } else if (el.open) open();
  }

  return Object.freeze({ afterLoad, onClick: (t) => make(t.dataset.shape), stop: () => { turn += 1; timers.clear(timer); } });
}
