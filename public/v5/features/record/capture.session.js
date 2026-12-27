// UI3 step 6: one recording session. It owns the open devices, the count, the clock and the blobs; the rules live in capture.model.js and the
// words of a failure in errors.model.js. Every browser thing is an injected adapter (adapters.browser.js builds the real ones), so the failures
// run under node --test with fakes.
//   devices.open({ source, micId, camId }) -> { stream, mics, cams, micId, camId };  devices.close(stream)
//   recorder.start(stream, { source, onPiece(piece, n) }) -> { stop() -> Promise<{ blob, mime }>, onError(fn) }
//   meter.attach(stream, onLevel) -> detach();  timers.setInterval / clearInterval;  now() -> ms
//   keep (keep.browser.js, or null): the pieces of a recording also go to this browser's store until the take is saved, deleted or left behind
//   by his own choice. close() is that choice (the page asks first); a crash never calls it.
import * as C from './capture.model.js';
import { deviceProblem } from './errors.model.js';

const COUNT_FROM = 3;
const CLOCK_MS = 250;

export function createSession({ devices, recorder, meter, timers, now, makeUrl, revokeUrl, makeId, onChange = () => {}, keep = null, video = '', scriptVersion = null, source = 'voice' }) {
  let st = C.withSource(C.initial(), source);
  let open = null; // { stream, detach }
  let rec = null; // { handle, id, line, startedAt, clockTimer }
  let countTimer = null;
  let asking = false;
  let closed = false;
  let epoch = 0; // bumped when the page lets go of the devices: a stream that arrives from an older ask is closed at once
  const blobs = new Map(); // take id -> { blob, mime }
  const stored = new Set(); // take ids whose pieces in the store this page answers for
  const set = (next) => { if (closed) return; st = next; onChange(); };

  function closeDevices() {
    if (!open) return;
    try { open.detach?.(); } catch { /* the meter is gone with the stream */ }
    try { devices.close(open.stream); } catch { /* the devices were already off */ }
    open = null;
  }
  const forget = (id) => { stored.delete(id); keep?.drop(id); };
  const stopCount = () => { if (countTimer !== null) { timers.clearInterval(countTimer); countTimer = null; } };

  async function openDevices() {
    if (asking) return;
    asking = true;
    closeDevices();
    set(C.asking(st));
    const asked = epoch;
    try {
      const got = await devices.open({ source: st.source, micId: st.micId, camId: st.camId });
      if (closed || asked !== epoch) { devices.close(got.stream); return; } // he left, or the tab went away, while the browser was asking: the camera goes off again
      let detach;
      try { detach = meter.attach(got.stream, (level) => set(C.setLevel(st, level))); } catch (err) { try { devices.close(got.stream); } catch { /* already off */ } throw err; } // never leave the stream on
      open = { stream: got.stream, detach };
      set(C.ready(st, got));
    } catch (err) {
      set(C.failed(st, deviceProblem(err, { source: st.source }), ''));
    } finally {
      asking = false;
    }
  }

  const makeTake = (id, { blob, mime }, startedAt) => ({ id, url: makeUrl(blob), seconds: (now() - startedAt) / 1000, bytes: blob?.size ?? 0, source: st.source, mime });

  /** The clock tick: the length and the size so far; at the server's limit the recording stops and the take is kept. */
  function watch(handle, startedAt) {
    const bytes = handle.bytes?.() ?? 0;
    set(C.progress(st, (now() - startedAt) / 1000, bytes));
    if (C.limitStatus(st.source, bytes) === 'full') finish(null).then(() => set(C.withNotice(st, 'limit')));
  }

  /** Ends the recording: adds the take unless it is empty, then goes on with `problem` (null = no problem). */
  async function finish(problem) {
    if (!rec || closed) return;
    const { handle, id, line, startedAt, clockTimer } = rec;
    rec = null;
    timers.clearInterval(clockTimer);
    let result = null;
    try { result = await handle.stop(); } catch { result = null; }
    if (closed) return; // he left while it finished: no picture address is made that nobody would let go
    if (problem) closeDevices(); // it stopped by itself: the camera and microphone go off; Record again asks for them again
    const take = result?.blob ? makeTake(id, result, startedAt) : null;
    if (take && !C.isEmptyTake(take)) {
      blobs.set(id, { blob: result.blob, mime: result.mime });
      set(C.addTake(st, line, take));
      set(problem ? C.failed(st, problem) : C.toReady(st));
      return;
    }
    if (take) { revokeUrl(take.url); forget(id); } else { stored.delete(id); keep?.letGo(id); } // nothing came back from the recorder: the pieces written so far can be offered again
    set(C.failed(st, problem ?? 'empty'));
  }

  return Object.freeze({
    state: () => st,
    blobOf: (id) => blobs.get(id) ?? null,
    canRecord: (line) => st.phase === 'ready' && Boolean(open) && C.canAdd(st, line),
    open: openDevices,
    setSource(source) { epoch += 1; closeDevices(); set(C.withSource(st, source)); },
    async choose(kind, id) { set(C.withDevice(st, kind, id)); await openDevices(); },
    /** After a problem: Record again goes back to ready when the devices are still on, else asks again. */
    recover() { if (open && st.phase === 'problem') set(C.toReady(st)); else openDevices(); },
    begin(line) {
      if (!open || st.phase !== 'ready' || !C.canAdd(st, line)) return;
      let left = COUNT_FROM;
      set(C.counting(st, left));
      countTimer = timers.setInterval(() => {
        left -= 1;
        if (left > 0) { set(C.counting(st, left)); return; }
        stopCount();
        const id = makeId();
        const writer = keep?.writer({ id, video, line, source: st.source, version: scriptVersion });
        if (writer) stored.add(id);
        const onPiece = (piece, n) => { if (!closed) writer?.put(n, piece).then((why) => { if (why) set(C.onlyPage(st, id, why)); }); };
        let handle;
        try { handle = recorder.start(open.stream, { source: st.source, onPiece }); } catch { forget(id); closeDevices(); set(C.failed(st, 'recorder')); return; }
        const startedAt = now();
        const clockTimer = timers.setInterval(() => watch(handle, startedAt), CLOCK_MS);
        rec = { handle, id, line, startedAt, clockTimer };
        handle.onError?.((why) => { finish(why === 'unplugged' ? 'unplugged' : 'recorder'); });
        set(C.recording(st, id));
      }, 1000);
    },
    cancelCount() { stopCount(); if (st.phase === 'counting') set(C.toReady(st)); },
    stop: () => finish(null),
    pick: (line, id) => set(C.pick(st, line, id)),
    remove(line, id) {
      const gone = C.takesOf(st, line).find((t) => t.id === id);
      const next = C.removeTake(st, line, id);
      if (gone && next !== st) { revokeUrl(gone.url); blobs.delete(id); forget(id); }
      set(next);
    },
    saving: (id) => set(C.saving(st, id)),
    saved(line, id) {
      const gone = C.takesOf(st, line).find((t) => t.id === id);
      if (gone?.url) revokeUrl(gone.url);
      blobs.delete(id);
      forget(id);
      set(C.saved(st, line, id));
    },
    /** A take found in the browser's store comes back as a take of its line; false = the line takes no more. */
    restore({ id, line, source, seconds, version = null }, blob) {
      if (closed || !C.canAdd(st, line)) return false;
      stored.add(id);
      keep?.hold(id);
      blobs.set(id, { blob, mime: blob.type });
      set(C.addTake(st, line, { id, url: makeUrl(blob), seconds, bytes: blob.size, source, mime: blob.type, readVersion: version }));
      return true;
    },
    clearSaveProblem: () => set(C.clearSaveProblem(st)),
    saveFailed: (key, why) => set(C.saveFailed(st, key, why)),
    /** Turns the camera and microphone off; the takes stay. */
    release() {
      epoch += 1;
      stopCount();
      if (rec) { // being put away while recording: the take is finished first, then the devices go off and the screen asks again
        const done = finish(null);
        closeDevices();
        done.then(() => { if (!closed && st.phase === 'ready') set(C.withSource(st, st.source)); });
        return;
      }
      closeDevices();
      if (['ready', 'asking', 'counting'].includes(st.phase)) set(C.withSource(st, st.source));
    },
    close() {
      closed = true;
      stopCount();
      if (rec) { timers.clearInterval(rec.clockTimer); rec = null; }
      closeDevices();
      for (const list of Object.values(st.takes)) for (const t of list) revokeUrl(t.url);
      blobs.clear();
      for (const id of [...stored]) forget(id); // he chose to leave these behind
    },
  });
}
