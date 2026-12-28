// UI3: the videos of the list are saved one after the other, each through the one upload the Edit screen uses (edit.upload.js): the key of
// what the page said goes with every file, and after "a setting changed" nothing is sent before he has read the new note and presses again.
// No DOM: the list, the calls and the truth come in, so node tests run it with fakes.
import { uploadRecording } from '../edit/edit.upload.js';
import { again, arrived, failed, saved, sending, share, waiting } from './list.model.js';
import { problemOf } from './problems.model.js';

const HOLDS = Object.freeze(['consent', 'changed', 'unchecked']); // nothing was sent: the file waits for his next press

/**
 * store = { get(), set(list) }; upload(file, { consent, truthKey, onProgress, signal }); takes() -> the names of the takes the video has now;
 * had = the names of those it had before this list; truth = { keys(), refresh(), answer() } (edit.upload.js).
 * -> { end, last }. end: 'done' (every file is saved or says why not) | 'consent' | 'changed' | 'unchecked' (stopped before a file) |
 * 'stopped' (he left). last = { state, text } of the last file saved, or null.
 */
export async function saveFiles({ store, upload, takes, had, truth, consent, signal = null }) {
  const put = (list) => store.set(list);
  // Whether a file whose answer was lost is there after all: true, false, or null when the app cannot be asked.
  const isThere = async (row) => { try { return arrived(store.get(), row, had, await takes()); } catch { return null; } };
  // It stays unsure also when the app does not have it: it may still be checking the file, so it is asked again before the file is sent again.
  const settle = (id, there, err) => put(there ? saved(store.get(), id) : failed(store.get(), id, { ...(there === null ? { key: 'offline', why: '' } : problemOf(err)), unsure: true }));
  let last = null;
  for (let row = waiting(store.get())[0]; row; row = waiting(store.get())[0]) {
    const { id, file } = row;
    if (row.unsure) {
      const there = await isThere(row);
      if (there !== false) { settle(id, there); continue; }
    }
    put(sending(store.get(), id));
    const calls = { upload: (_video, chosen, opts) => upload(chosen, { ...opts, signal, onProgress: (part) => put(share(store.get(), id, part)) }) };
    const out = await uploadRecording({ calls, file, consent, truth });
    if (signal?.aborted) return { end: 'stopped', last };
    if (HOLDS.includes(out.state)) { put(again(store.get(), id)); return { end: out.state, last }; }
    if (out.state === 'lost') { settle(id, await isThere(row), out.err); continue; }
    if (out.state === 'failed') { put(failed(store.get(), id, problemOf(out.err))); continue; }
    put(saved(store.get(), id));
    last = { state: out.state, text: out.text };
    // Saved, but a setting changed on the way: the files behind it wait for the new note.
    if (out.refresh) await truth.refresh();
    if (out.refresh && waiting(store.get()).length) return { end: 'changed', last };
  }
  return { end: 'done', last };
}
