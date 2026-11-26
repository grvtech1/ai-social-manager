// R4-V2 P4-B3: <pp-job-status job-id | content-id | post-ids="a,b"> shows ONE line of plain words for a job or for the uploads of a publish
// ("Rendering your video…", "Done.", "YouTube done. Instagram uploading."). It follows the one jobs poller (core/jobs.js). It has no live
// region of its own (X9: only two exist): a CHANGE of the words is said politely through announce(); the first line is not (he just pressed
// the button). Pure at import; the element is defined only where customElements exists.
import { announce } from '../core/a11y.js';
import { getJobs, lazyApi } from '../core/jobs.js';
import { query } from '../core/query.js';
import { describeStatus } from '../../js/status.js';
import { plainError } from '../../js/plain-errors.js';

const PLATFORMS = Object.freeze({ youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook' });
const TEXT = Object.freeze({ done: 'Done.', failed: 'Failed.', stopped: 'Stopped.', paused: 'Waiting. Background work is paused.', needs: 'pp-job-status needs job-id, content-id or post-ids' });
const FAILED_POST = new Set(['failed', 'missed']);
const DONE_POST = new Set(['published']);

/** The words for a job (a row of the poller, or a finished one): what it is doing, or how it ended; '' when we do not know. */
export function jobText(job) {
  switch (job.status) {
    case 'queued': case 'running': return describeStatus({}, [job]).line1;
    case 'paused': return TEXT.paused;
    case 'succeeded': return TEXT.done;
    case 'cancelled': return TEXT.stopped;
    case 'failed': return job.error ? `${TEXT.failed} ${plainError(job.error)?.what ?? job.error}` : TEXT.failed;
    default: return '';
  }
}

function lineOf(post) {
  const name = PLATFORMS[post.platform] ?? post.platform;
  if (DONE_POST.has(post.state)) return { text: `${name} done.`, final: true };
  if (post.needsManualCheck) return { text: `${name} needs your check.`, final: true };
  if (FAILED_POST.has(post.state)) return { text: `${name} failed.`, final: true };
  if (post.state === 'held_for_review') return { text: `${name} is held for your review.`, final: true };
  return { text: `${name} uploading.`, final: false };
}

/** One sentence per post id (in that order) from the GET /api/posts rows; final = none is still going out. A post not listed yet is skipped. */
export function uploadLines(posts, postIds) {
  const lines = postIds.map((id) => posts.find((p) => p.id === id)).filter(Boolean).map(lineOf);
  return { lines: lines.map((l) => l.text), text: lines.map((l) => l.text).join(' '), final: lines.length > 0 && lines.every((l) => l.final) };
}

/** Wires one element. deps: { subscribe(fn) -> off, snapshot?(), announce(kind, text), loadPosts() -> posts }. Returns { destroy }. */
export function bindJobStatus(el, { subscribe, snapshot, announce: say, loadPosts }) {
  const jobId = el.getAttribute('job-id');
  const contentId = el.getAttribute('content-id');
  const postIds = (el.getAttribute('post-ids') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!jobId && !contentId && postIds.length === 0) throw new TypeError(TEXT.needs);
  let last = '';
  let off = null;
  let over = false;
  let loading = false;
  // `silent`: the sheet around it speaks once for it. `status-id`: speak into that status inside a dialog (the page's polite region is
  // inert while a modal is open); an id that is not on the page falls back to the page region.
  const quiet = el.hasAttribute('silent');
  const statusId = el.getAttribute('status-id');
  const speak = (text) => {
    if (quiet) return;
    const target = statusId ? el.ownerDocument?.getElementById(statusId) : null;
    if (target) target.textContent = text; else say('polite', text);
  };

  const show = (text) => {
    if (!text || text === last) return;
    const changed = last !== '';
    last = text;
    el.textContent = text;
    if (changed) speak(text);
  };
  const destroy = () => {
    over = true;
    const stop = off;
    off = null;
    stop?.();
  };
  const match = (j) => (jobId ? j.id === jobId : j.contentId === contentId);

  async function refreshPosts() {
    if (loading || over) return;
    loading = true;
    try {
      const r = uploadLines(await loadPosts(), postIds);
      if (over) return;
      show(r.text);
      if (r.final) destroy();
    } catch {
      // the list could not be read: the last line stays, the next tick tries again (no error line for a status line)
    } finally {
      loading = false;
    }
  }

  const onEvent = (ev) => {
    if (over) return;
    if (postIds.length) { if (ev.type !== 'error') refreshPosts(); return; }
    if (ev.type === 'tick') { const j = ev.jobs.find(match); if (j) show(jobText(j)); }
    else if (ev.type === 'change') { const f = ev.finished.find(match); if (f) show(jobText(f)); }
  };

  off = subscribe(onEvent);
  const snap = snapshot?.();
  if (snap && snap.at !== null) onEvent({ type: 'tick', jobs: snap.jobs, active: snap.active }); // a poller that is already running does not wait for its next tick
  if (postIds.length) refreshPosts();
  return Object.freeze({ destroy });
}

const defaults = () => ({
  subscribe: (fn) => getJobs().subscribe(fn),
  snapshot: () => getJobs().snapshot(),
  announce,
  loadPosts: () => query('posts:status', () => lazyApi('GET', '/api/posts'), { signal: null }),
});

/** Registers <pp-job-status> once; false where there is no custom element registry (node --test). */
export function definePpJobStatus(registry = globalThis.customElements) {
  if (!registry || registry.get('pp-job-status')) return false;
  registry.define('pp-job-status', class extends globalThis.HTMLElement {
    connectedCallback() { this.binding = bindJobStatus(this, defaults()); }
    disconnectedCallback() { this.binding?.destroy(); this.binding = null; }
  });
  return true;
}
definePpJobStatus();
