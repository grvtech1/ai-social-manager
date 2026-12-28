// Edit while the app makes this video: the line above the edit that says so, kept true by the app's jobs poller. His changes are saved as always; the app
// takes no new version meanwhile, so the same line answers "Next: Check" then, with the way to Check.
import { MAKING } from '../../strings/en.making.js';
import { loadReview } from '../review/review.api.js';

const W = MAKING.edit;

/** The server keeps his draft and takes no new version while it works on the video (src/content/edit-drafts.js assertNoMutatingJob). */
const isNotNow = (err) => err?.status === 409 && /edit or render in progress/i.test(err.message);

/** changed(): the line is another one now. */
export function createMaking({ api, id, jobs, signal, changed }) {
  const href = `#/review/${encodeURIComponent(id)}`;
  let on = false; // the app makes this video now
  let refused = false; // he pressed Next meanwhile
  let work = null; // the work of the app at the last look

  function set(next, said) {
    if (next === on && said === refused) return;
    [on, refused] = [next, said];
    changed();
  }
  const take = (detail) => { const now = detail?.making?.state === 'making'; set(now, refused && now); };

  const off = jobs.subscribe((ev) => {
    if (ev.type !== 'tick') return;
    const active = ev.jobs.map((j) => `${j.id}:${j.status}`).join();
    const unseen = !active && (on || refused); // nothing runs, though the line says so: the work came and went between two looks
    if (active === work && !unseen) return;
    work = active;
    if (!on && !refused && !ev.jobs.some((j) => j.contentId === id)) return; // the app works on something else
    loadReview(api, id).then(take, () => { work = null; }); // asked again at the next look
  });
  signal.addEventListener('abort', off, { once: true });

  return Object.freeze({
    /** A newer answer of GET /api/content/:id. */
    take,
    /** Next was refused only because the app works on this video now: the line says it (true), and nothing of his is lost. */
    refused(err) {
      if (!isNotNow(err)) return false;
      set(on, true);
      return true;
    },
    /** { text, href, refused }, or null while the app does not make it. */
    line: () => (on || refused ? { text: refused ? W.notNow : W.now, href, refused } : null),
  });
}
