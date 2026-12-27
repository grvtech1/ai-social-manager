// What "Show over these words" knows of his files: read from the app (GET /api/content/:id/editor/over) when the panel opens
// and when the draft uses one, and kept while the screen is open. No page element.
const SEARCH_MS = 250; // after his last letter
const REST_MS = 5000; // after no answer: a drawing does not ask again before that
const NONE = Object.freeze({ files: [], next: null, q: '', taken: '', busy: '', why: '' });
const why = (err) => [err?.message, err?.hint].filter(Boolean).join(' ');

/** ask({ takeId?, fromWord?, toWord?, q?, after? }) -> the app's answer; changed(): something to draw; signal: the screen goes away. */
export function createOverFiles({ ask, changed, signal, timers = globalThis, now = () => Date.now() }) {
  let known = new Map(); // every file that was in an answer, by its id
  let gone = new Set(); // files the draft names and the app does not have
  let [places, lay] = [[], null];
  let list = NONE;
  let words = null;
  let turn = 0; // an answer that a newer question has overtaken does not count
  let timer = null;
  let [reading, rest, trouble] = [false, 0, '']; // of `need`

  /** What the player has read of a file (its length, its shape) stays when the app names the file again. */
  const withRead = (item, old = known.get(item.id)) => (old ? { ...item, seconds: item.seconds ?? old.seconds, ...(old.iw ? { iw: old.iw, ih: old.ih } : {}) } : item);
  function take(got) {
    known = new Map([...known, ...[...got.used, ...got.files].map((item) => [item.id, withRead(item)])]);
    [places, lay] = [got.places, got.lay];
  }

  async function read(after = '') {
    turn += 1;
    const mine = turn;
    timers.clearTimeout(timer);
    list = { ...list, busy: after ? 'older' : 'list', why: '' };
    changed();
    try {
      const got = await ask({ ...words, q: list.q, after });
      if (signal.aborted) return;
      take(got);
      if (mine === turn) list = { ...list, files: [...(after ? list.files : []), ...got.files], next: got.next, taken: got.taken ?? '', busy: '' };
    } catch (err) {
      if (signal.aborted || mine !== turn) return;
      list = { ...list, busy: '', why: why(err) };
    }
    changed();
  }

  return Object.freeze({
    /** The panel's list: { files, next, q, taken, busy: '' | 'list' | 'older', why }. */
    list: () => ({ ...list, files: list.files.map((f) => known.get(f.id)) }),
    item: (id) => known.get(id) ?? null,
    known: () => known,
    lost: (id) => gone.has(id),
    /** Why the files the draft uses could not be read; '' while they are asked for, or known. */
    trouble: () => trouble,
    /** "Try again": the next drawing asks at once. */
    retry() { [rest, trouble] = [0, '']; },
    places: () => places,
    lay: () => lay,
    /** For which words he chooses now ({ takeId, fromWord, toWord }, as the app counts them). The files of the last time stay to be seen while they are read again. */
    open(next) {
      words = next;
      list = { ...NONE, files: list.q ? [] : list.files };
      return read();
    },
    find(q) {
      list = { ...list, q };
      timers.clearTimeout(timer);
      timer = timers.setTimeout(() => read(), SEARCH_MS);
    },
    older() { if (!list.busy && list.next) read(list.next); },
    again: () => read(),
    /** The files the draft uses: the ones not known yet are asked for, all in one question. */
    need(ids) {
      if (reading || now() < rest || ids.every((id) => known.has(id) || gone.has(id))) return;
      reading = true;
      ask({}).then((got) => {
        if (signal.aborted) return;
        take(got);
        gone = new Set(ids.filter((id) => !known.has(id)));
        [reading, trouble] = [false, ''];
        changed();
      }).catch((err) => {
        [reading, rest, trouble] = [false, now() + REST_MS, why(err)];
        if (!signal.aborted) changed();
      });
    },
    /** The player has read a file: its shape (iw x ih), and the length of a clip where the app did not know it. */
    learn(id, { seconds = null, iw, ih }) {
      const item = known.get(id);
      if (!item || item.iw) return;
      known = new Map([...known, [id, { ...item, seconds: item.seconds ?? seconds, iw, ih }]]);
      changed();
    },
  });
}
