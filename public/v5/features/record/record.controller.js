// UI3 step 6: the Record screen's controller. It holds what is on screen (the line, the size, the mode, the tick, the leave question) and turns
// clicks and keys into calls on the session, the prompter and the upload. No DOM: the route gives it `paint(parts)` ('script', 'side') and `live()`,
// and tests give it fakes.
import { truthOf } from './truth.model.js';
import * as R from './read.model.js';
import * as C from './capture.model.js';
import { RECORD, CAPTURE } from '../../strings/en.record.js';
import { fmt } from '../../strings/en.js';
import { savedNote, wayOn } from './saved.model.js';

const MAKING = Object.freeze(['counting', 'recording']);

export function createRecordController({ id, truth: firstTruth = null, recheck = async () => {}, model, storage, session, prompter, wake, upload, fullscreen, paint, live, say = () => {}, box = () => null, addFiles = () => {} }) {
  const total = model.lines.length;
  let pos = Object.freeze({ index: Math.min(R.readPlace(storage, id, model.lines), total), total });
  let sizeStep = R.readSize(storage);
  let mode = 'lines';
  let consent = false;
  let consentMsg = false;
  let leave = 0;
  let answer = null; // { promise, resolve } of the open leave question
  let wakeState = null;
  let fullMsg = '';
  let notes = Object.freeze({}); // take id -> what the server did with it (savedNote)
  let added = ''; // what the app said when his own files were saved
  let truth = firstTruth; // what leaves the laptop, as the server last said (null = unknown)
  const structKey = () => JSON.stringify({ ...session.state(), level: 0, seconds: 0, bytes: 0 }); // the clock, the level and the size are patched in place: a redraw under a press would swallow Stop
  let lastKey = structKey();
  let saidOnlyPage = session.state().onlyPage;

  // A voice-only take is a narration: one for the whole script, read through in either mode. A camera take is of the line on screen.
  const lineKey = () => (mode === 'prompter' || session.state().source === 'voice' ? C.WHOLE : Math.min(pos.index, total - 1));
  const phase = () => session.state().phase;
  const making = () => MAKING.includes(phase());
  const moving = () => making() && lineKey() !== C.WHOLE; // the line does not change under a camera take
  const ui = () => Object.freeze({ truth, mode, sizeStep, sizeTop: R.SIZE_STEPS.length - 1, wake: wakeState, consent, consentMsg, leave, notes, added, wayOn: wayOn(session.state(), added), full: fullscreen.active(), fullOk: fullscreen.supported(), fullMsg });

  function go(next) {
    if (moving() || next === pos) return;
    pos = next;
    R.savePlace(storage, id, pos.index, model.lines);
    paint(['script', 'side']);
  }
  function size(step) {
    sizeStep = step;
    R.saveSize(storage, step);
    paint(['script']);
  }
  function closeAsk(yes) {
    if (!answer) return;
    const { resolve } = answer;
    answer = null;
    leave = 0;
    paint(['side']);
    resolve(yes);
  }
  function recordKey() {
    const p = phase();
    if (p === 'recording') return session.stop();
    if (p === 'counting') return session.cancelCount();
    if (p === 'ready') return session.begin(lineKey());
    return p === 'problem' ? session.recover() : session.open();
  }

  /** A take found in the browser's store goes back to its line, and the page shows that line. '', or why it cannot. */
  function keepFound(take, blob) {
    // A voice take is of the whole script; so is one of a line the script no longer has.
    const line = take.source === 'voice' || take.line === C.WHOLE || take.line >= total ? C.WHOLE : take.line;
    const no = C.whyNoAdd(session.state(), line);
    if (no) return no === 'memory' ? CAPTURE.memoryFull : fmt(CAPTURE.tooMany, { n: C.MAX_TAKES });
    if (session.state().source !== take.source) session.setSource(take.source);
    if (take.source === 'camera') {
      if (mode === 'prompter' && line !== C.WHOLE) prompter.stop();
      mode = line === C.WHOLE ? 'prompter' : 'lines';
      if (line !== C.WHOLE) { pos = Object.freeze({ index: line, total }); R.savePlace(storage, id, line, model.lines); }
    }
    session.restore({ ...take, line }, blob);
    paint(['script', 'side']);
    return '';
  }

  async function use() {
    const take = C.chosenOf(session.state(), lineKey());
    if (!take || take.used || session.state().savingId) return;
    if (!consent) { consentMsg = true; paint(['side']); return; }
    const line = lineKey();
    const result = await upload(line, take.id);
    if (result?.ok) {
      consent = false;
      const note = savedNote({ truth: truthOf(truth), source: result.source, response: result.response });
      notes = Object.freeze({ ...notes, [take.id]: note });
      say(`${CAPTURE.used} ${note}`);
    }
    paint(['side']);
  }

  async function prompterAct(name) {
    const run = { ptoggle: () => prompter.toggle(), pfaster: () => prompter.faster(), pslower: () => prompter.slower(), pmirror: () => prompter.mirror(), pup: () => prompter.page(-1), pdown: () => prompter.page(1), ptop: () => prompter.top() }[name];
    if (run) { run(); paint(['script']); return; }
    if (name !== 'pfull' || !fullscreen.supported()) return;
    try { await fullscreen.toggle(box()); fullMsg = ''; } catch { fullMsg = RECORD.prompter.fullNo; }
    paint(['script']);
  }

  const acts = {
    next: () => go(R.next(pos)),
    back: () => go(R.back(pos)),
    sizeUp: () => size(R.sizeUp(sizeStep)),
    sizeDown: () => size(R.sizeDown(sizeStep)),
    mode: ({ mode: m }) => {
      if (!['lines', 'prompter'].includes(m) || m === mode || making()) return;
      if (mode === 'prompter') prompter.stop();
      mode = m;
      paint(['script', 'side']);
    },
    source: ({ source }) => { R.saveSource(storage, source); return session.setSource(source); },
    device: ({ device, value }) => session.choose(device, value),
    open: () => session.open(),
    fix: () => session.recover(),
    voice: () => { session.setSource('voice'); return session.open(); },
    release: () => session.release(),
    recheck: async () => { await recheck(); session.clearSaveProblem(); paint(['side']); }, // Check again: read what leaves the laptop again; the take stays
    record: () => recordKey(),
    stop: () => session.stop(),
    cancel: () => session.cancelCount(),
    pick: ({ take }) => session.pick(lineKey(), take),
    del: ({ take }) => session.remove(lineKey(), take),
    use,
    addFiles,
    leaveStay: () => closeAsk(false),
    leaveGo: () => closeAsk(true),
  };

  return Object.freeze({
    pos: () => pos,
    ui,
    keepFound,
    busy: making,
    args: () => ({ id, model, st: session.state(), p: prompter.state(), pos, ui: ui() }),
    act(name, data = {}) { return acts[name] ? acts[name](data) : prompterAct(name); },
    key(ev) {
      if (leave) { if (ev.key === 'Escape') { ev.preventDefault?.(); closeAsk(false); } return; }
      const action = mode === 'prompter' ? R.prompterKey(ev) : R.keyAction(ev);
      const map = { toggle: 'ptoggle', faster: 'pfaster', slower: 'pslower', mirror: 'pmirror', full: 'pfull' };
      if (!action || action === 'escape') return;
      if (action === 'next' && moving()) return;
      ev.preventDefault?.();
      this.act(map[action] ?? action);
    },
    setConsent(v) { consent = v === true; consentMsg = false; },
    setAdded(text) { added = text; say(text); paint(['side']); },
    setWake(state) { wakeState = state; paint(['script']); },
    gesture: () => { wake.hold(); },
    prompterChanged: () => paint(['script']),
    // A take being made counts too: leaving then would throw it away.
    unsavedCount: () => C.unsaved(session.state()).length + (phase() === 'recording' ? 1 : 0),
    askLeave(n) {
      if (answer) return answer.promise;
      leave = n;
      let resolve;
      const promise = new Promise((res) => { resolve = res; });
      answer = { promise, resolve };
      paint(['side']);
      return promise;
    },
    /** The tab went to the background: with nothing being recorded the camera and microphone go off (one press turns them on again). */
    hidden(isHidden) { if (isHidden && !['recording', 'counting'].includes(session.state().phase)) session.release(); },
    /** The page is being left (or put to sleep): the camera and microphone go off whatever is happening. */
    pageHide() { session.release(); },
    truthNow: () => truth,
    /** A newer answer: the sentences under the take change at once (not while recording: the recorder side is left alone until it stops). */
    setTruth(next) {
      const same = JSON.stringify(next) === JSON.stringify(truth);
      if (JSON.stringify(next?.keys ?? null) !== JSON.stringify(truth?.keys ?? null)) { consent = false; consentMsg = false; } // what he ticked was for the old note
      truth = next;
      if (!same && !['recording', 'counting'].includes(session.state().phase)) paint(['side']);
    },
    sessionChanged() {
      const { onlyPage, recId } = session.state();
      if (onlyPage !== saidOnlyPage) { saidOnlyPage = onlyPage; say(onlyPage[recId] === 'space' ? CAPTURE.onlyPageRoom : CAPTURE.onlyPage); }
      const key = structKey();
      if (key === lastKey) { live(session.state()); return; }
      lastKey = key;
      paint(['side']);
    },
  });
}
