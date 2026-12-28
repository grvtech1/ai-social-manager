// UI3: one file to a video as one flow, no DOM: the key of what the page said goes with the file, after a "setting changed" answer the new note is read
// (as the Record screen does) and nothing goes before his next press, and a lost reply is never sent twice. `truth` = { keys(), refresh() }: the keys
// the page holds now (null: not known) and a read of the server's answer again (-> the new keys, or null).
import { lostReply } from '../../core/write-guard.js';
import { outcomeOf } from './edit.upload.model.js';

/**
 * -> { state, text?, refresh?, err? }. state: 'consent' | 'changed' | 'unchecked' (nothing was sent: the file waits for his next press) |
 * 'queued' | 'waits' | 'kept' | 'saved' | 'held' (saved, and `text` says what follows; refresh = he reads the new note) | 'lost' | 'failed' (with `err`).
 */
export async function uploadRecording({ calls, id, file, consent, truth, now = Date.now() }) {
  if (consent !== true) return { state: 'consent' };
  const keys = truth.keys();
  // Never sent without a key from an answer the page read: it reads again, and even then he reads what it now says first.
  if (!keys) return { state: await truth.refresh() ? 'changed' : 'unchecked' };
  try {
    const response = await calls.upload(id, file, { consent: true, truthKey: keys.camera, reader: keys.reader });
    const out = outcomeOf({ response, now, truth: truth.answer?.() ?? null });
    return { ...out, refresh: out.state === 'held' };
  } catch (err) {
    if (err?.code !== 'record_changed') return { state: lostReply(err) ? 'lost' : 'failed', err };
    await truth.refresh();
    return { state: 'changed' };
  }
}
