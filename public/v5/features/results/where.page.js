// Results: "Where viewers left" on a video that is on YouTube. One is open at a time, under its row.
import { lineOf, momentsOf, trafficRows, whyNoLine } from './where.model.js';
import { whereView } from './where.view.js';
import { askPlatform, connectedPlatforms } from './ask.js';
import { jobError } from '../ideas/job-watch.js';
import { STRINGS, fmt } from '../../strings/en.js';

const D = STRINGS.results.due;
const T = STRINGS.results.where;
const about = { platform: STRINGS.post.platform.youtube };

/** Why the press on "Ask YouTube now" brought nothing, or '' when the job ran. */
function problemOf({ end, job, err }) {
  if (end === 'done') return '';
  if (end === 'later') return fmt(D.askLater, about);
  if (end === 'slow') return fmt(D.askSlow, about);
  if (end === 'failed') return fmt(T.askFailed, { why: jobError(job) });
  if (err?.code === 'offline' || err?.code === 'timeout') return D.askLost;
  return fmt(T.askFailed, { why: String(err?.message ?? '').replace(/\.?$/, '.') });
}

const enc = encodeURIComponent;

async function readVideo(api, postId) {
  const [retention, seen, connected] = await Promise.all([
    api('GET', `/api/analytics/posts/${enc(postId)}/retention`), api('GET', `/api/analytics/observations/${enc(postId)}`), connectedPlatforms(api),
  ]);
  const report = retention?.report ?? null;
  const moments = momentsOf(report);
  return {
    status: 'ready', line: lineOf(retention?.points), moments, duration: report?.duration ?? 0, named: Boolean(report),
    notes: report?.notes ?? [], traffic: trafficRows(seen?.raw), why: whyNoLine({ connected: connected.youtube, unavailable: seen?.unavailable }),
  };
}

/** `posts()` is the current list of published posts. click(target) is true when the press was for this part. */
export function createWhere({ view, posts, api, live, timers }) {
  let open = ''; // the video whose line is shown
  let state = null;
  let turn = 0; // an answer for a panel that was closed or opened again is dropped

  const find = (selector, key) => [...view.querySelectorAll(selector)].find(el => el.dataset[key] === open);
  const slotOf = () => find('[data-where-slot]', 'whereSlot');
  const postOf = () => posts().find(p => p.contentId === open && p.platform === 'youtube'); // newest first: the newest upload

  function draw() {
    const slot = slotOf();
    if (slot) slot.innerHTML = String(whereView(state));
    find('[data-where]', 'where')?.setAttribute('aria-expanded', 'true');
  }

  async function load(extra = {}) {
    const mine = ++turn;
    state = { status: 'loading' };
    draw();
    let next;
    try {
      next = { ...(await readVideo(api, postOf().id)), ...extra };
    } catch {
      next = { status: 'failed' };
    }
    if (!live() || mine !== turn) return;
    state = next;
    draw();
    // An answer that comes late does not take the focus out of a box he is typing in.
    const slot = slotOf();
    if (!slot?.ownerDocument?.activeElement?.matches?.('input, textarea')) slot?.querySelector('[data-where-title]')?.focus();
  }

  function close() {
    const opener = find('[data-where]', 'where');
    const slot = slotOf();
    if (slot) slot.innerHTML = '';
    opener?.setAttribute('aria-expanded', 'false');
    open = '';
    turn += 1;
    return opener;
  }

  async function ask() {
    if (state.asking) return;
    const mine = turn;
    state = { ...state, asking: true };
    draw();
    const result = await askPlatform({ api, timers, live, postId: postOf().id });
    if (!live() || mine !== turn) return;
    const problem = problemOf(result);
    load({ asked: !problem, problem });
  }

  function click(target) {
    const opener = target.closest('[data-where]');
    if (opener) {
      const id = opener.dataset.where;
      const again = id === open;
      if (open) close();
      if (!again) {
        open = id;
        load();
      }
    } else if (target.closest('[data-where-close]')) close()?.focus();
    else if (target.closest('[data-where-retry]')) load();
    else if (target.closest('[data-where-ask]')) ask();
    else return false;
    return true;
  }

  return { click, redraw: () => { if (open) draw(); } };
}
