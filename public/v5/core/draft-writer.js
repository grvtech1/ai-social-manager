// App v5 W1.4: writes drafts without slowing typing. A key restarts a 500 ms wait for its video + field; when it ends the last words are
// kept (or the draft is cleared, if the words are the saved ones again). flush() writes everything waiting now (the page is closing).
// A store that throws is ignored: typing must never break because of storage.
export const DRAFT_WAIT_MS = 500;

export function createDraftWriter({ drafts, timers, wait = DRAFT_WAIT_MS }) {
  const waiting = new Map(); // `${contentId}\n${field}` -> { contentId, field, text, baseline, handle }
  const idOf = (contentId, field) => `${contentId}\n${field}`;

  function commit(item) {
    try {
      if (item.text === item.baseline) drafts.clear(item.contentId, item.field);
      else drafts.save(item.contentId, item.field, item.text, item.baseline);
    } catch {
      // nothing is kept; typing goes on
    }
  }

  function cancel(contentId, field) {
    const id = idOf(contentId, field);
    const item = waiting.get(id);
    if (!item) return;
    timers.clear(item.handle);
    waiting.delete(id);
  }

  function write(contentId, field, text, baseline) {
    cancel(contentId, field);
    const item = { contentId, field, text, baseline, handle: null };
    item.handle = timers.set(() => { waiting.delete(idOf(contentId, field)); commit(item); }, wait);
    waiting.set(idOf(contentId, field), item);
  }

  function flush() {
    const items = [...waiting.values()];
    items.forEach((item) => timers.clear(item.handle));
    waiting.clear();
    items.forEach(commit);
  }

  return Object.freeze({ write, cancel, flush });
}
