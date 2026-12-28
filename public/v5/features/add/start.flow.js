// UI3 "Edit your recording": what "Start my edit" does. The video is made with the first file that really goes, so looking at the page, a
// missing tick or a note he has not read makes nothing; when no file could be saved the empty video is taken back. Files for a video that is
// there (`video`) go the same way, but nothing is made, taken back or started. No DOM.
import { counts, waiting } from './list.model.js';
import { saveFiles } from './save.flow.js';

/**
 * calls = { create(title) -> { contentId }, upload(id, file, opts), takes(id), drop(id), start(id) } (add.api.js); had() = the names of the
 * takes the video had before this list.
 * press({ title, consent }) -> null (a second press while the first works) or { end, id, last }. end, besides saveFiles' own:
 *   'none' no file was saved | 'some' one or more could not be saved: he tries again, leaves them out, or presses again to go on without them |
 *   'done' the edit of video `id` has begun.
 */
export function createStart({ calls, store, truth, video = null, had = () => [] }) {
  const fresh = video === null;
  let id = video;
  let busy = false;
  let stop = new AbortController();

  /** Nothing may be left that looks like a video of his. When it cannot be taken back now, the next press goes on with it. */
  async function takeBack() {
    try { await calls.drop(id); id = null; } catch { /* the next press uses it */ }
  }

  async function run({ title, consent }) {
    const goOn = waiting(store.get()).length === 0;
    const upload = async (file, opts) => {
      id ??= (await calls.create(title)).contentId;
      return calls.upload(id, file, opts);
    };
    const { end, last } = await saveFiles({ store, upload, takes: async () => (id ? calls.takes(id) : []), had: had(), truth, consent, signal: stop.signal });
    const { saved, failed } = counts(store.get());
    if (fresh && id && !saved) await takeBack();
    if (end !== 'done') return { end, id, last };
    if (!saved) return { end: 'none', id, last };
    if (failed && !goOn) return { end: 'some', id, last };
    if (fresh) await calls.start(id).catch(() => {}); // not reached: the run starts two minutes after the last file, and Edit says so
    return { end: 'done', id, last };
  }

  return Object.freeze({
    async press(form) {
      if (busy) return null;
      busy = true;
      stop = new AbortController();
      try { return await run(form); } finally { busy = false; }
    },
    /** He leaves the page: the file on its way is stopped and no other one goes. */
    leave: () => stop.abort(),
  });
}
