// UI3: the upload part of the Edit screen's page before an edit exists (no recording yet, or one still waiting). Browser glue: it owns the upload's own
// state (his tick, the answer about where the recording goes, a file kept after "a setting changed"), turns the page's events into the flow
// (edit.upload.js) and gives the route what to draw. The route only passes its pieces in; nothing here touches the editor.
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { UP } from '../../strings/en.edit.upload.js';
import { truthOf } from '../../core/send-truth.model.js';
import { sendsView } from '../../core/send-truth.view.js';
import { uploadRecording } from './edit.upload.js';
import { isHeldReason, waitingText } from './edit.upload.model.js';

const E = STRINGS.edit;
const why = (err) => [err?.message ?? String(err), err?.hint].filter(Boolean).join(' ');

/** `redraw()` draws the page again (only while it is a state page), `reload()` reads the screen again. */
export function createUploadPart({ calls, id, redraw, reload, now = () => Date.now() }) {
  let truth; // undefined: not read yet; null: could not be read; else the server's answer
  let consent = false;
  let busy = false;
  let say = '';
  let bad = false;
  let held = null; // a file kept after "a setting changed" (never sent)
  let reading = false;
  let heldBack = false; // saved but not sent (a setting changed during the upload): the page that follows says where it would go now

  // The waiting page of a recording kept but not sent (also after a reload) says where it would go now.
  const wantsWhere = (s) => s.mode === 'waiting' && isHeldReason({ reason: s.reason, job: s.raw?.takes?.jobs?.transcribe });
  async function readTruth() {
    if (reading) return holder.keys();
    reading = true;
    truth = await calls.truth(id);
    reading = false;
    redraw();
    return holder.keys();
  }
  const holder = { keys: () => truthOf(truth).keys ?? null, refresh: readTruth, answer: () => truth ?? null };

  async function send(file) {
    if (busy || !file) return;
    busy = true; say = ''; bad = false; redraw();
    const out = await uploadRecording({ calls, id, file, consent, truth: holder, now: now() });
    heldBack = out.state === 'held';
    busy = false; consent = false; say = out.text; bad = out.bad; held = out.held ?? null; // his tick is per file and per note: the next send needs a fresh one
    if (out.refresh) await readTruth();
    if (out.response || out.reload) {
      try { await reload(); } catch (err) { say = `${say} ${fmt(E.loadFailed, { why: why(err) })}`; bad = true; }
    }
    redraw();
  }

  return Object.freeze({
    /** What the route adds to the state page's arguments. */
    page(s) {
      const noTake = s.mode === 'noTake';
      const showWhere = noTake || heldBack || wantsWhere(s);
      const known = truthOf(truth).known;
      const where = !showWhere ? '' : truth === undefined ? html`<p class="rec-hint" role="status">${UP.checking}</p>` : sendsView({ source: 'camera', truth, id, screen: 'edit', domId: 'e-sends' });
      return {
        busy, say, bad, consent, where, held: held?.name ?? '', ready: known,
        recheck: noTake && truth !== undefined && !known,
        reason: s.mode === 'waiting' ? waitingText({ jobs: s.raw?.takes?.jobs, reason: s.reason, now: now() }) : s.reason,
      };
    },
    /** A problem to say on the page (the screen could not be read again). */
    fail(text) { say = text; bad = true; redraw(); },
    /** Read the answer about where a recording goes, once, when the page for "no recording yet" is first drawn. */
    ensure(s) { if ((s.mode === 'noTake' || wantsWhere(s)) && truth === undefined && !reading) readTruth(); },
    /** His tick and his file. True when the event was this part's. */
    change(ev) {
      if (ev.target.id === 'e-consent') { consent = ev.target.checked === true; redraw(); return true; }
      if (ev.target.id !== 'e-file') return false;
      const file = ev.target.files?.[0];
      if (file && !busy && consent) send(file);
      return true;
    },
    /** The file kept after "a setting changed", and "Check again" for an answer that could not be read. True when the click was this part's. */
    click(ev) {
      if (ev.target.closest('#e-held')) { send(held); return true; }
      if (ev.target.closest('[data-check-truth]')) { readTruth(); return true; }
      return false;
    },
  });
}
