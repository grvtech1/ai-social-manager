// UI3: files without words on the Edit page: his press on "Hear it again" or "Leave it out", and the look at the job until it is done.
// An edit he has not changed is made again by the server and opened anew; his own edit is never touched. Browser glue, no DOM of its own.
import { fmt } from '../../strings/en.js';
import { NOWORDS as W } from '../../strings/en.edit.wait.js';
import { aiReader } from '../../core/send-truth.model.js';
import { withOut } from '../takes/marks.model.js';
import { goesLines } from './edit.upload.model.js';
import { leftOf, namesText, noWordsRow, noteRow } from './nowords.view.js';

const EVERY = 5000; // ms between looks at the job
const BUSY = new Set(['queued', 'running', 'paused']);
const TELLING = /^New take: /; // src/content/first-edit-make.js newTelling
const why = (err) => [err?.message ?? String(err), err?.hint].filter(Boolean).join(' ');

/** state(): the screen's state; draw(): the notice bands; load(): reads the screen again; reopen(): the edit was made anew; signal: the page goes away. */
export function createNoWords({ calls, id, state, draw, load, reopen, signal, timers = globalThis }) {
  let busy = false;
  let asked = false; // his press was taken, and the page does not know the job yet
  let watching = false;
  let last = null; // the job at the last look: the time it still needs goes down while he looks
  let error = '';
  let note = null; // { text, link }: what the last press did

  const info = () => {
    const { takes, detail } = state()?.raw ?? {};
    return takes?.withoutWords ? { ...takes.withoutWords, paused: detail?.making?.paused === true } : null;
  };
  const jobIn = (takes) => (BUSY.has(takes?.jobs?.transcribe?.status) ? takes.jobs.transcribe : null);
  const wait = () => new Promise((go) => { timers.setTimeout(go, EVERY); });

  /** Until the job that hears his files is done; then the page shows what came of it. */
  async function watch(names) {
    if (watching) return;
    watching = true;
    let takes = null;
    while (!signal.aborted && (!takes || jobIn(takes))) {
      await wait();
      if (!signal.aborted) takes = await calls.takes(id).catch(() => null); // a lost look is tried again
      const now = jobIn(takes);
      const changed = now && (now.status !== last?.status || leftOf(now.progress) !== leftOf(last.progress));
      last = now ?? last;
      if (changed && !signal.aborted) draw();
    }
    watching = false; asked = false; last = null;
    if (signal.aborted) return;
    const made = takes.jobs?.transcribe?.result ?? {};
    const anew = made.editReady && !made.unchanged;
    note = anew ? { text: names ? fmt(W.made, { names }) : W.madeAgain } : null;
    await (anew ? reopen() : load()).catch((err) => { error = why(err); });
    draw();
  }

  async function press(what) {
    const files = info()?.without ?? [];
    if (busy || !files.length) return;
    const names = namesText(files);
    const takes = state().raw.takes.takes;
    busy = true; error = ''; note = null; draw();
    try {
      if (what === 'again') {
        await calls.hear(id, files.map((f) => f.id), state().raw.takes.reader, null, state().raw.takes.asks);
        asked = true;
      } else {
        for (const { id: takeId } of files) {
          const take = takes.find((t) => t.id === takeId);
          await calls.exclude(takeId, withOut(take?.exclude ?? [], take?.seconds));
        }
        note = { text: fmt(files.length === 1 ? W.leftOut : W.leftOutMany, { names }), link: true };
        await load();
      }
    } catch (err) {
      note = null;
      error = Number.isInteger(err?.status) ? fmt(what === 'again' ? W.failed : W.outFailed, { why: why(err) }) : W.lost;
      if (err?.status === 409) await load().catch(() => {}); // something changed: the row says what is there now, and the next press is about that
    }
    busy = false;
    draw();
    if (asked) watch(names);
  }

  return Object.freeze({
    /** The row for the notice bands; '' when there is nothing to say. */
    row() {
      const { reason = '', raw } = state() ?? {};
      const files = noWordsRow({ info: info(), job: last ?? jobIn(raw?.takes) ?? (asked ? { status: 'queued' } : null), busy, error, goes: goesLines({ kaggle: raw?.takes?.kaggle, reader: aiReader(raw?.takes?.reader) }) });
      const telling = TELLING.test(reason) ? noteRow({ text: fmt(W.stays, { telling: reason }), id, link: true }) : '';
      const rules = raw?.takes?.aiNotAsked ? noteRow({ text: W.aiNotAsked, id, link: true }) : '';
      const said = [files, telling, rules, note ? noteRow({ ...note, id }) : ''].filter((r) => String(r) !== '');
      return said.length ? said : '';
    },
    /** After the page was read: a job that is hearing his files already is followed. */
    look() { if (jobIn(state()?.raw?.takes)) watch(namesText(info()?.without ?? [])); },
    /** True when the press was this part's. */
    click(d) {
      if (!d.nowords) return false;
      press(d.nowords);
      return true;
    },
  });
}
