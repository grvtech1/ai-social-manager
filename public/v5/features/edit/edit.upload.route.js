// UI3: the Edit screen's page before an edit exists: no recording yet (the shared part that adds his videos stands there, features/add), or one still
// waiting (why; where it would go now after "a setting changed"; Start now while the app waits for more files). Browser glue: it gives the route what
// to draw and puts the shared part in its place. The route only passes its pieces in; nothing here touches the editor.
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { UP } from '../../strings/en.edit.upload.js';
import { makeReturn } from '../../core/return-target.js';
import { sendsView } from '../../core/send-truth.view.js';
import { isHeldReason, startsLater, waitingText } from './edit.upload.model.js';

const E = STRINGS.edit;
const why = (err) => [err?.message ?? String(err), err?.hint].filter(Boolean).join(' ');

/** `add` = createAddPart (features/add/add.part.js); `redraw()` draws the page again (only while it is a state page), `reload()` reads the screen again. */
export function createUploadPart({ calls, id, add, redraw, reload, now = () => Date.now() }) {
  let truth; // undefined: not read yet; null: could not be read; else the server's answer
  let reading = false;
  let busy = false;
  let say = '';
  let bad = false;
  let adding = null; // { box, part }: where the shared part stands

  const jobOf = (s) => s.raw?.takes?.jobs?.transcribe ?? null;
  // The waiting page of a recording kept but not sent (also after a reload) says where it would go now.
  const wantsWhere = (s) => s.mode === 'waiting' && isHeldReason({ reason: s.reason, job: jobOf(s) });
  async function readTruth() {
    reading = true;
    truth = await calls.truth(id);
    reading = false;
    redraw();
  }
  async function readAgain() {
    try { await reload(); } catch (err) { say = fmt(E.loadFailed, { why: why(err) }); bad = true; redraw(); }
  }
  /** His videos are saved. That the app starts soon is said by the page that follows; anything else the app answered is said here. */
  function added({ last }) {
    say = last && last.state !== 'queued' ? last.text : '';
    bad = false;
    readAgain();
  }
  async function startNow() {
    if (busy) return;
    busy = true; say = ''; bad = false; redraw();
    try { await calls.start(id); } catch (err) { say = fmt(UP.startFailed, { why: why(err) }); bad = true; }
    busy = false;
    if (bad) redraw(); else await readAgain();
  }

  return Object.freeze({
    /** What the route adds to the state page's arguments. */
    page(s) {
      const waits = s.mode === 'waiting';
      const where = !wantsWhere(s) ? '' : truth === undefined ? html`<p class="rec-hint" role="status">${UP.checking}</p>` : sendsView({ source: 'camera', truth, id, screen: 'edit', domId: 'e-sends' });
      return { busy, say, bad, where, later: waits && startsLater(jobOf(s), now()), reason: waits ? waitingText({ jobs: s.raw?.takes?.jobs, reason: s.reason, now: now() }) : s.reason };
    },
    /** A problem to say on the page (the screen could not be read again). */
    fail(text) { say = text; bad = true; redraw(); },
    /** After the page is drawn: the shared part goes into its box (null on every other page); a held recording's answer is read once. */
    ensure(s, box = null) {
      if (adding && adding.box !== box) { adding.part.destroy(); adding = null; }
      if (box && !adding) adding = { box, part: add({ root: box, video: id, back: makeReturn({ route: 'edit', id }), done: added }) };
      if (wantsWhere(s) && truth === undefined && !reading) readTruth();
    },
    /** True when the click was this part's. */
    click(ev) {
      if (!ev.target.closest('[data-start]')) return false;
      startNow();
      return true;
    },
    /** Files on their way, and the question before he leaves with them. */
    onWay: () => adding?.part.count() ?? 0,
    ask: (n) => adding.part.ask(n),
    end() { adding?.part.destroy(); adding = null; },
  });
}
