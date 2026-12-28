// UI3: the state of "add videos" (the files, his tick, where they would go, what a press came to) and what his presses do. No DOM: the calls,
// the reader of a file and the drawing come in, so node tests run it with fakes. `video` = the video the files are for; null = "Edit your
// recording", where Start my edit makes the video.
import { freshLines, truthOf } from '../../core/send-truth.model.js';
import * as L from './list.model.js';
import { createStart } from './start.flow.js';

const onItsWay = (list) => list.rows.find((r) => r.state === 'sending');

/**
 * look(file) -> Promise<{ seconds, picture }>; free(url) lets a picture go; draw() = the page is drawn again; share(row) = only its percent moved;
 * done({ id, last }) = the files are saved (last = what the app said about the last one, or null). read() must have answered before he sees it.
 */
export function createAddControl({ calls, video = null, look, free, draw, share, done }) {
  const fresh = video === null;
  let list = L.EMPTY;
  let left = []; // the files of his last choice that were left out, and why
  let had = fresh ? [] : null; // the names of the takes the video had before this list; null: could not be read
  let truth = null; // the server's answer about where they would go; null: could not be read
  let consent = false;
  let busy = false;
  let made = false; // the new recording is there, with its name
  let note = '';
  let last = null;
  let gone = false;

  const paint = () => { if (!gone) draw(); };
  const known = () => had !== null && (fresh ? freshLines(truth).length > 1 : truthOf(truth).known);
  const holder = { keys: () => (known() ? truthOf(truth).keys : null), refresh: async () => { await read(); return holder.keys(); }, answer: () => truth };
  const store = {
    get: () => list,
    set(next) {
      const was = onItsWay(list);
      const now = onItsWay(next);
      list = next;
      if (now && now.id === was?.id) { if (!gone) share(now); } else paint();
    },
  };
  const start = createStart({ calls, store, truth: holder, video, had: () => had });
  // What a press came to is said for as long as it is true.
  const holds = { busy: () => busy, files: () => !list.rows.length, consent: () => !consent, changed: () => true, unchecked: () => !known(), none: () => L.counts(list).failed > 0, some: () => L.counts(list).failed > 0 };

  /** Where the files would go now, and how many takes the video has. What he ticked was for the old note (the rule of the Record screen). */
  async function read() {
    const before = JSON.stringify(holder.keys());
    const counted = fresh || list.rows.some((r) => r.state === 'saved' || r.unsure); // files of this list are no older takes
    const [answer, takes] = await Promise.all([fresh ? calls.truth() : calls.truthOf(video), counted ? had : calls.takes(video).catch(() => null)]);
    truth = answer;
    had = takes;
    if (JSON.stringify(holder.keys()) !== before) consent = false;
    paint();
  }

  async function see(row) {
    const seen = await look(row.file);
    if (gone || !list.rows.some((r) => r.id === row.id)) { if (seen.picture) free(seen.picture); return; }
    list = L.look(list, row.id, seen);
    paint();
  }

  async function press(title) {
    if (busy) return 'busy';
    if (!list.rows.length || !consent) { note = list.rows.length ? 'consent' : 'files'; paint(); return note; }
    const { waiting, saved } = L.counts(list);
    if (!waiting && !saved) list = list.rows.reduce((all, r) => L.again(all, r.id), list); // none is saved: the button tries them all again
    busy = true;
    note = '';
    left = [];
    paint();
    const out = await start.press({ title: title.trim(), consent });
    made = fresh && out.id !== null;
    last = out.last ?? last;
    if (gone) return 'gone';
    if (out.end === 'done') { done({ id: out.id, last }); return 'done'; }
    busy = false;
    note = out.end;
    paint();
    return note;
  }

  return Object.freeze({
    state: () => Object.freeze({ fresh, starts: fresh && truth?.soundGoes !== 'nowhere', list, left, truth, known: known(), phone: fresh && truth?.why === 'phone', consent, busy, locked: busy || made, note: note && holds[note]() ? note : '' }),
    read,
    press,
    add(files) {
      if (busy) { note = 'busy'; paint(); return; } // nothing goes without a press after he chose it
      const shown = new Set(list.rows.map((r) => r.id));
      const out = L.addFiles(list, files, { taken: had?.length ?? 0 });
      list = out.list;
      left = out.left;
      const more = list.rows.filter((r) => !shown.has(r.id));
      if (more.length) consent = false; // his tick was for the people in the files he saw then
      paint();
      for (const row of more) see(row);
    },
    out(id) {
      const row = list.rows.find((r) => r.id === id);
      const next = L.leaveOut(list, id);
      if (!row || next === list) return;
      list = next;
      if (row.picture) free(row.picture);
      paint();
    },
    /** One file again. While others are on their way it goes after them, else at once. */
    async again(id, title = '') {
      list = L.again(list, id);
      if (busy) { paint(); return 'busy'; }
      return press(title);
    },
    tick(on) { consent = on === true; paint(); },
    /** He has read which files were left out. */
    seen() { left = []; paint(); },
    /** How many files are not saved while they are on their way (0: he may leave). */
    onWay: () => (busy ? list.rows.filter((r) => r.state === 'ready' || r.state === 'sending').length : 0),
    last: () => last,
    leave() { gone = true; start.leave(); },
  });
}
