// The Post screen while a post is on its way: it asks the app again on its own, so that "Sending" does not stand there after the video is out.
// Pure but for what comes in: the reading, the timers and the page (a test drives it with a fake clock). Only this PC is asked, no platform.
export const FAST_MS = 5_000;
export const SLOW_MS = 30_000;
/** Nothing changed for this long: ask less often. An upload takes a few minutes; a platform may take much longer. */
export const SLOW_AFTER_MS = 10 * 60_000;
/** A post whose time is ahead: look again then, and at least this often. */
export const AHEAD_MS = 15 * 60_000;
/** This many looks with no answer in a row, and the page says that what it shows may be old. */
export const LOST_AFTER = 3;

const MOVES = new Set(['uploading', 'processing_remote']);
const QUEUED = new Set(['pending', 'scheduled']);
const GOES = new Set(['', 'sending', 'turn', 'late']); // a queued post in any other case (paused, held) waits for him, not for time

/** How long until the next look, or null when no post of this video changes on its own. quietMs = how long nothing has changed. */
export function nextLook({ states = [], posts = [], now, quietMs = 0 }) {
  const beat = quietMs >= SLOW_AFTER_MS ? SLOW_MS : FAST_MS;
  const waits = states.flatMap(({ state, say, postId }) => {
    if (MOVES.has(state)) return [beat];
    if (state === 'needs_reconciliation') return say === '' || say === 'lookChecking' ? [SLOW_MS] : [];
    const own = state === 'scheduled_remote'; // the platform posts it; the app hears of it later
    if (!own && !(QUEUED.has(state) && GOES.has(say))) return [];
    const ahead = Date.parse(posts.find((p) => p.id === postId)?.scheduled_at ?? '') - now;
    if (ahead > 0) return [Math.min(ahead + 1000, AHEAD_MS)];
    return [own ? SLOW_MS : beat];
  });
  return waits.length ? Math.min(...waits) : null;
}

/**
 * read() asks once and answers true when something changed; it throws when there was no answer. facts() = { states, posts } as shown now.
 * lost(true | false): the app stopped answering, or answers again. timers = { set, clear, now }; page = the document.
 * -> { follow: the screen was read (again): start from here, stop }
 */
export function createPostWatch({ read, facts, lost = () => {}, timers, page, signal }) {
  let timer = null;
  let changedAt = timers.now();
  let misses = 0;
  let looking = false;
  let turn = 0; // a look that was under way when the screen was read anew plans nothing

  function plan() {
    if (timer !== null) timers.clear(timer);
    timer = null;
    if (signal.aborted) return;
    const wait = nextLook({ ...facts(), now: timers.now(), quietMs: timers.now() - changedAt });
    if (wait !== null) timer = timers.set(look, wait);
  }
  async function look() {
    timer = null;
    if (signal.aborted || page?.hidden) return; // in the background: asked when he looks at it again
    const mine = turn;
    looking = true;
    try {
      const changed = await read();
      if (misses >= LOST_AFTER && !signal.aborted) lost(false);
      misses = 0;
      if (changed) changedAt = timers.now();
    } catch (err) {
      misses += 1;
      if (misses === 1) console.warn('Post: the posts could not be read again', err);
      if (misses === LOST_AFTER && !signal.aborted) lost(true);
    } finally {
      looking = false;
    }
    if (mine === turn) plan();
  }
  page?.addEventListener?.('visibilitychange', () => {
    if (page.hidden || looking || timer !== null || nextLook({ ...facts(), now: timers.now() }) === null) return;
    look();
  }, { signal });
  signal.addEventListener('abort', () => { if (timer !== null) timers.clear(timer); timer = null; }, { once: true });
  return Object.freeze({ follow() { turn += 1; misses = 0; changedAt = timers.now(); plan(); } });
}

/** Draws with draw(), then puts the focus (and the caret) back on the same control when the drawing replaced it. */
export function keepFocus(view, draw, page = globalThis.document) {
  const was = page?.activeElement;
  const inside = Boolean(was && was !== page.body && view.contains(was));
  const find = inside ? markOf(was) : '';
  const caret = inside && typeof was.selectionStart === 'number' ? [was.selectionStart, was.selectionEnd] : null;
  draw();
  if (!find || page.activeElement === was) return;
  const el = view.querySelector(find);
  if (!el || el.disabled) return;
  el.focus({ preventScroll: true });
  if (caret) el.setSelectionRange?.(...caret);
}

/** A selector for this control: its id, its data attributes, its address, or its name and value. '' = nothing to find it by. */
function markOf(el) {
  if (el.id) return `[id="${CSS.escape(el.id)}"]`;
  if (el.localName === 'summary') return markOf(el.parentElement) && `${markOf(el.parentElement)} > summary`;
  const attrs = [...(el.attributes ?? [])];
  const data = attrs.filter((a) => a.name.startsWith('data-'));
  return (data.length ? data : attrs.filter((a) => ['href', 'name', 'value'].includes(a.name))).map((a) => `[${a.name}="${CSS.escape(a.value)}"]`).join('');
}
