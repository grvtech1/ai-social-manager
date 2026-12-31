// UI3: the Edit screen's page before an edit exists: no recording yet (the shared part that adds his videos stands there, features/add), or one still
// waiting (why; Start now while the app waits for more files; Find my words when nothing hears it, Make my first edit when its words are there, and
// where its sound and words go then). Browser glue: it gives the route what to draw and puts the shared part in its place. The route only passes its pieces in; nothing here touches the editor.
import { STRINGS, fmt } from '../../strings/en.js';
import { UP } from '../../strings/en.edit.upload.js';
import { WAIT } from '../../strings/en.edit.wait.js';
import { TRUTH } from '../../strings/en.record.truth.js';
import { makeReturn } from '../../core/return-target.js';
import { placeNames } from '../../core/place-names.js';
import { filesNotHeard, goesLines, startsLater, waitSteps, waitingText, wayOn } from './edit.upload.model.js';

const E = STRINGS.edit;
const why = (err) => [err?.message ?? String(err), err?.hint].filter(Boolean).join(' ');

/** `add` = createAddPart (features/add/add.part.js); `laptop`: hearing starts on the laptop only (src/web/phone.js); `redraw()` draws the page again (only while it is a state page), `reload()` reads the screen again. */
export function createUploadPart({ calls, id, add, redraw, reload, laptop = true, now = () => Date.now() }) {
  let busy = false;
  let say = '';
  let bad = false;
  let adding = null; // { box, part }: where the shared part stands
  let reader; // who the page on screen says reads the words
  let takeIds; // and of which takes
  let toHear; // the takes without words that it shows
  let asks; // and the takes as it shows them, as the server marked them

  async function readAgain() {
    try { await reload(); } catch (err) { say = fmt(E.loadFailed, { why: why(err) }); bad = true; redraw(); }
  }
  /** His videos are saved. That the app starts soon is said by the page that follows; anything else the app answered is said here. */
  function added({ last }) {
    say = last && last.state !== 'queued' ? placeNames(last.text) : '';
    bad = false;
    readAgain();
  }
  /** One press, one request: `start` lets the run that waits begin, `hear` finds the words (and makes the edit) when nothing is queued, `makeFirst` makes the edit of words that are there. */
  async function begin(what) {
    if (busy) return;
    busy = true; say = ''; bad = false; redraw();
    let changed = false; // refused because the page is of before: it is read again, and says why
    try { await calls[what](id, ...(what === 'makeFirst' ? [true, reader, takeIds, asks] : what === 'hear' ? [[], reader, toHear, asks] : [])); } catch (err) { say = fmt(what === 'start' ? UP.startFailed : WAIT.findFailed, { why: why(err) }); bad = true; changed = err?.status === 409; }
    busy = false;
    if (bad && !changed) redraw(); else await readAgain();
  }

  return Object.freeze({
    /** What the route adds to the state page's arguments. */
    page(s) {
      if (s.mode !== 'waiting') return { busy, say, bad, reason: s.reason };
      const takes = s.raw?.takes;
      const paused = s.raw?.detail?.making?.paused === true;
      reader = takes?.reader;
      takeIds = takes?.firstEdit?.takeIds;
      toHear = takes?.toHear;
      asks = takes?.asks;
      const act = startsLater(takes?.jobs?.transcribe, now()) ? 'start' : wayOn({ kind: s.kind, jobs: takes?.jobs, firstEdit: takes?.firstEdit, withoutWords: takes?.withoutWords });
      const steps = s.kind === 'recording' ? waitSteps({ takes, reason: s.reason, laptop, paused, now: now() }) : [];
      return { busy, say, bad, act, laptop, steps, reason: waitingText({ jobs: takes?.jobs, reason: s.reason, paused, now: now() }), files: filesNotHeard(takes?.jobs), goes: act === 'find' ? goesLines(takes ?? {}) : act === 'make' ? [TRUTH.fresh.words[takes.reader]] : [] };
    },
    /** A problem to say on the page (the screen could not be read again). */
    fail(text) { say = text; bad = true; redraw(); },
    /** After the page is drawn: the shared part goes into its box (null on every other page). */
    ensure(s, box = null) {
      if (adding && adding.box !== box) { adding.part.destroy(); adding = null; }
      if (box && !adding) adding = { box, part: add({ root: box, video: id, back: makeReturn({ route: 'edit', id }), done: added }) };
    },
    /** True when the click was this part's. */
    click(ev) {
      const button = ev.target.closest('[data-start], [data-find], [data-make]');
      if (!button) return false;
      begin('find' in button.dataset ? 'hear' : 'make' in button.dataset ? 'makeFirst' : 'start');
      return true;
    },
    /** Files on their way, and the question before he leaves with them. */
    onWay: () => adding?.part.count() ?? 0,
    ask: (n) => adding.part.ask(n),
    end() { adding?.part.destroy(); adding = null; },
  });
}
