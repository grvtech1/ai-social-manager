// UI3: the Edit screen's upload as one flow, no DOM: the key of what the page said goes with the file, a "setting changed" answer keeps the file and
// reads the new note (as the Record screen does), and a lost reply is never sent twice. `truth` = { keys(), refresh() }: the keys the page holds now
// (null: not known) and a read of the server's answer again (-> the new keys, or null).
import { fmt, STRINGS } from '../../strings/en.js';
import { WRITE } from '../../strings/en.write.js';
import { UP } from '../../strings/en.edit.upload.js';
import { lostReply } from '../../core/write-guard.js';
import { outcomeOf } from './edit.upload.model.js';

const why = (err) => [err?.message ?? String(err), err?.hint].filter(Boolean).join(' ');

/**
 * -> { state, text, bad, held, reload?, refresh?, response? }. `held` is the file to send again after he read the new note (never when it was saved).
 * state: 'consent' | 'changed' | 'unchecked' (nothing was sent) | 'queued' | 'waits' | 'kept' | 'saved' | 'held' (saved) | 'lost' | 'failed' (with `err`).
 */
export async function uploadRecording({ calls, id, file, consent, truth, now = Date.now() }) {
  if (consent !== true) return { state: 'consent', text: UP.consent, bad: true, held: file };
  const keys = truth.keys();
  if (!keys) {
    // Never sent without a key from an answer the page read: it reads again, and even then he reads what it now says first.
    const fresh = await truth.refresh();
    return fresh ? { state: 'changed', text: UP.changed, bad: true, held: file } : { state: 'unchecked', text: UP.unchecked, bad: true, held: file };
  }
  try {
    const response = await calls.upload(id, file, { consent: true, truthKey: keys.camera });
    const out = outcomeOf({ response, now, truth: truth.answer?.() ?? null });
    return { ...out, bad: false, held: null, response, ...(out.state === 'held' ? { refresh: true } : {}) };
  } catch (err) {
    if (err?.code === 'record_changed') {
      await truth.refresh();
      return { state: 'changed', text: UP.changed, bad: true, held: file };
    }
    if (lostReply(err)) return { state: 'lost', text: WRITE.unknown, bad: true, held: null, reload: true };
    return { state: 'failed', text: fmt(STRINGS.edit.uploadFailed, { why: why(err) }), bad: true, held: null, err };
  }
}

