// Check while there is no finished video to check: keeps the card true, and starts or stops the making. The app's one jobs poller says when work moved;
// then the video is read again. A video that is there goes back to Check (leave). No page here: making.panel.js draws.
import { lostReply } from '../../core/write-guard.js';
import { fmt } from '../../strings/en.js';
import { MAKING as M } from '../../strings/en.making.js';
import { REMAKE } from '../../strings/en.remake.js';
import { makingPage, timesOf } from './making.model.js';
import { plainWhy } from './making.why.js';
import { cancelWork, makeVideo, readSettings } from './remake.api.js';
import { warnings } from './remake.model.js';
import { loadReview } from './review.api.js';

const HEADING = '#mv-h';

/** What the making stands at: a change of this is heard, once. */
const standing = ({ making }) => [making?.state, making?.needs, making?.doing, making?.steps?.find((s) => s.state !== 'done')?.id].join();

function heardOf(page, titleBefore) {
  const at = page.rows.find((r) => r.look === 'now' || r.look === 'wait');
  const now = at && !page.main ? fmt(M.now, { step: at.name }) : page.why || page.lines.join(' ');
  return [page.title === titleBefore ? '' : `${page.title}.`, now].filter(Boolean).join(' ');
}

/** What he has to know before the app starts: it may cost, or post by itself after. His own voice costs nothing. */
function asksOf(detail, settings, { go, edited }) {
  const { paid, auto } = warnings(detail, settings, go.stage);
  return [paid && !edited && REMAKE.paid, auto && REMAKE[auto]].filter(Boolean);
}

/** The app is away for a moment (true), or it was started again and does not know this browser until he opens it from its icon ('restarted');
 * a phone it does not know any more has to be paired again ('unpaired'). */
const awayOf = (err) => (err?.status !== 401 ? true : err.code === 'phone_unpaired' ? 'unpaired' : 'restarted');

/** stays(detail): is this still a page of the card. paint({ page, ask, busy, stopping, error, offline, focus }); say(text): heard once; leave(detail): the video is there. */
export function makingController({ detail, api, jobs, workshop, stays, paint, say, leave, now = Date.now }) {
  const id = detail.item.id;
  let alive = true;
  let at = now(); // when the newest answer came: the times go on from there
  let newest = null; // the newest question: only its answer is drawn, a slower older one is dropped
  let work = null; // the active work of the app at the last look
  let ui = Object.freeze({ ask: null, busy: false, stopping: false, error: '', offline: false });
  let gone = null; // when the app stopped answering: the times stand still from there
  const page = () => makingPage(detail, { workshop, plain: plainWhy });

  function show(patch = {}, focus = null) {
    if (!alive) return;
    ui = Object.freeze({ ...ui, ...patch });
    gone = ui.offline ? gone ?? now() : null;
    paint({ ...ui, page: page(), focus });
  }

  function take(next) {
    const [title, stood] = [page().title, standing(detail)];
    detail = next;
    at = now();
    if (!stays(next)) { cleanup(); leave(next); return; }
    const moved = standing(next) !== stood;
    if (moved || page().title !== title) say(heardOf(page(), title));
    show({ error: '', offline: false, ...(moved ? { ask: null } : {}) }); // an open question was about what stood there before
  }

  /** Done when the newest answer is drawn: a look of the poller often overtakes the answer that his press waits for. */
  function read() {
    if (!alive) return Promise.resolve();
    const mine = loadReview(api, id).then((next) => {
      if (mine !== newest) return newest;
      if (alive) take(next);
      return null;
    });
    newest = mine;
    return mine;
  }
  const look = () => read().catch((err) => show({ offline: awayOf(err) }));

  async function start(confirmed) {
    if (ui.busy) return;
    show({ busy: true, ask: null, error: '' });
    try {
      if (!confirmed) {
        const [next, settings] = await Promise.all([loadReview(api, id), readSettings(api)]);
        if (!alive) return;
        if (standing(next) !== standing(detail)) { take(next); show({ busy: false }, HEADING); return; } // it moved meanwhile: shown, nothing is sent
        const ask = asksOf(next, settings, page());
        if (ask.length) { show({ busy: false, ask }, '[data-mv-do="no"]'); return; } // never the yes: a second Enter must not start it
      }
      await makeVideo(api, id);
      jobs.tickNow();
      await read();
      show({ busy: false }, HEADING);
    } catch (err) {
      const stood = standing(detail);
      await read().catch(() => {});
      show({ busy: false, ...(standing(detail) === stood ? { error: lostReply(err) ? M.noAnswer : M.notStarted } : {}) });
    }
  }

  async function stopIt() {
    const { stop } = page();
    if (!stop || ui.stopping) return;
    show({ stopping: true, error: '' });
    const error = await cancelWork(api, stop).then(() => '', (err) => (lostReply(err) ? M.offline : REMAKE.late));
    await read().catch(() => {});
    show({ stopping: false, error });
  }

  const off = jobs.subscribe((ev) => {
    if (ev.type === 'error') { show({ offline: awayOf(ev.error) }); return; }
    if (ev.type !== 'tick') return;
    const active = ev.jobs.map((j) => `${j.id}:${j.status}`).join();
    const unseen = !active && ['making', 'busy'].includes(detail.making?.state); // nothing runs, though the page says so: a short step came and went between two looks
    if (active === work && !ui.offline && !unseen) return;
    work = active;
    look();
  });
  function cleanup() { alive = false; off(); }

  const DO = Object.freeze({ go: () => start(false), yes: () => start(true), no: () => show({ ask: null }, '[data-mv-do="go"]'), stop: stopIt });
  show();
  return Object.freeze({
    press: (action) => DO[action](),
    look,
    times: () => (detail.making?.state === 'making' ? timesOf(detail.making, Math.max(0, Math.round(((gone ?? now()) - at) / 1000))) : null),
    cleanup,
  });
}
