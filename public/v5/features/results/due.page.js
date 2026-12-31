// Results: the presses of the "numbers due" slip. It reads the list, saves what he typed (POST /api/posts/:id/numbers) or asks the platform,
// reads the list again and says what changed. One save at a time; nothing is sent while a box is wrong.
import { STRINGS, fmt } from '../../strings/en.js';
import { DEFAULT_AGES, dueQueue, lateWords, readNumbers, waitsFor } from './due.model.js';
import { createNumberDrafts } from './due.drafts.js';
import { dueView } from './due.view.js';
import { askPlatform, connectedPlatforms } from './ask.js';
import { jobError } from '../ideas/job-watch.js';

const T = STRINGS.results.due;
const names = STRINGS.post.platform;
const lineLost = err => err?.code === 'offline' || err?.code === 'timeout';
const refused = err => err?.status >= 400 && err.status < 500 && typeof err.message === 'string' && err.message;
const sentence = text => String(text).replace(/\.?$/, '.');

/**
 * `slot` holds [data-said] (the live line, which stays) and [data-body] (the slip). `live()` is false once the page was left or drawn again;
 * `onSaved()` is called when the numbers of a post may have changed. `storage` keeps what is typed and not saved.
 */
export function createDue({ slot, api, live, onSaved = () => {}, timers = globalThis, storage = null, now = Date.now, ages: given, openFor = '', came = false }) {
  const said = slot?.querySelector?.('[data-said]');
  const body = slot?.querySelector?.('[data-body]');
  if (!said || !body) return;
  const drafts = createNumberDrafts({ storage, now }); // what he typed: a redraw, another print or leaving Results keeps it
  let queue = [];
  const ages = Array.isArray(given) && given.length ? given : DEFAULT_AGES; // the check-in ages come with the page's own numbers
  let open = false; // the form: only when he asks, came by a link that names a post, or by the reminder of the numbers (`came`)
  let connected = {};
  let picked = '';
  let errors = [];
  let busy = false;
  let asking = '';
  let showAll = false;
  let failed = false;
  let drawn = ''; // the post whose boxes are on screen

  const current = () => queue.find(row => row.postId === picked) ?? queue[0];
  const say = words => { said.textContent = words; };

  function draw() {
    const item = current();
    // Another post on the slip: the old one's refusals go, and his caret never moves into the new one's box of the same name.
    const same = item?.postId === drawn;
    if (!same) errors = [];
    picked = drawn = item?.postId ?? '';
    const active = body.ownerDocument?.activeElement;
    const typing = same && active?.name && body.contains(active) ? active.name : '';
    body.innerHTML = String(dueView({
      failed, queue, item, open, errors, busy, asking, showAll, draft: item ? drafts.get(item) : {}, typedAt: item ? drafts.typedAt(item) : null, connected: Boolean(connected[item?.platform]),
    }));
    const box = typing && body.querySelector(`[name="${typing}"]`);
    if (box) {
      box.focus();
      box.setSelectionRange(box.value.length, box.value.length);
    }
  }

  const focusFirst = () => (body.querySelector('[aria-invalid="true"]') ?? body.querySelector('input'))?.focus();

  /** The form he opened or came for: ready to type, and whole in sight, not only its first button. */
  const stand = () => {
    (body.querySelector('[data-due-ask]') ?? body.querySelector('input'))?.focus();
    slot.scrollIntoView?.({ block: 'nearest' });
  };

  /** Reads the list again. false = it could not be read; the list on screen stays. */
  async function read() {
    try {
      const rows = await api('GET', '/api/analytics/due');
      if (!Array.isArray(rows)) throw new TypeError('not a list');
      drafts.keep(rows);
      queue = dueQueue(rows, ages);
      failed = false;
      return true;
    } catch {
      return false;
    }
  }

  async function load() {
    connected = await connectedPlatforms(api);
    failed = !(await read());
    if (openFor && queue.some(row => row.postId === openFor)) {
      picked = openFor;
      open = true;
    }
    open ||= came && queue.length > 0;
    // He comes back to the post he was typing on.
    picked ||= queue.find(row => drafts.has(row))?.postId ?? '';
    if (!live()) return;
    draw();
    if (came && queue.length) stand();
  }

  async function save() {
    const item = current();
    if (busy || !item) return;
    if (drafts.stale(item)) {
      drafts.drop(item);
      say(T.tooOld);
      draw();
      focusFirst();
      return;
    }
    const typed = readNumbers(item, drafts.get(item));
    errors = typed.errors;
    if (errors.length) {
      draw();
      focusFirst();
      return;
    }
    busy = true;
    say('');
    draw();
    const about = { title: item.title, platform: names[item.platform] };
    let outcome;
    try {
      const { saved } = await api('POST', `/api/posts/${encodeURIComponent(item.postId)}/numbers`, { label: item.label, values: typed.values });
      outcome = { saved };
      drafts.drop(item); // before anything else: he may have left meanwhile
    } catch (err) {
      outcome = { err };
    }
    const reread = await read();
    if (!live()) return;
    const left = queue.find(row => row.postId === item.postId);
    const gone = reread && !left;
    const waits = reread ? left : undefined; // a list that could not be read again says nothing about what still waits
    if (outcome.err) {
      if (lineLost(outcome.err)) say(gone ? fmt(T.lostSaved, about) : T.lost);
      else if (gone) say(T.gone);
      else say(refused(outcome.err) ? fmt(T.refused, { why: sentence(outcome.err.message) }) : T.saveFailed);
    } else {
      const words = [fmt(outcome.saved === 1 ? T.savedOne : T.saved, { ...about, n: outcome.saved }), lateWords(item)].filter(Boolean);
      if (waits) words.push(fmt(T.still, { list: waitsFor(waits).join(', ') }));
      else if (reread && !queue.length) words.push(T.done);
      say(words.join(' '));
    }
    picked = left ? item.postId : '';
    busy = false;
    draw();
    if (queue.length) focusFirst();
    else said.focus();
    onSaved();
  }

  async function ask() {
    const item = current();
    if (asking || !item) return;
    asking = item.postId;
    const about = { title: item.title, platform: names[item.platform] };
    say('');
    draw();
    const { end, job, err } = await askPlatform({ api, timers, live, postId: item.postId, label: item.label });
    if (!live()) return;
    const reread = end === 'done' ? await read() : false;
    if (!live()) return;
    asking = '';
    if (end === 'error') say(lineLost(err) ? T.askLost : fmt(T.askFailed, { ...about, why: sentence(err.message) }));
    else if (end === 'failed') say(fmt(T.askFailed, { ...about, why: jobError(job) }));
    else if (end === 'later') say(fmt(T.askLater, about));
    else if (end === 'slow') say(fmt(T.askSlow, about));
    else {
      const left = reread ? queue.find(row => row.postId === item.postId) : undefined;
      const n = job?.result?.metrics;
      if (!n) say(fmt(reread && !left ? T.filled : T.nothing, about));
      else say([fmt(n === 1 ? T.gotOne : T.got, { ...about, n }), left ? fmt(T.still, { list: waitsFor(left).join(', ') }) : ''].join(' ').trim());
      onSaved();
    }
    draw();
  }

  /** The press on Ask loses its button to the redraw: the live line takes the focus, unless he has moved on meanwhile. */
  async function askAndReturn() {
    await ask();
    const page = body.ownerDocument;
    if (live() && page && page.activeElement === page.body) said.focus();
  }

  slot.addEventListener('click', event => {
    const at = selector => event.target.closest(selector);
    const print = at('[data-due-pick]');
    if (at('[data-due-open]')) {
      open = true;
      draw();
      stand();
    } else if (print) {
      picked = print.dataset.duePick;
      errors = [];
      draw();
      focusFirst();
    } else if (at('[data-due-all]')) {
      showAll = true;
      draw();
      body.querySelector('[data-due-pick]')?.focus();
    } else if (at('[data-due-ask]')) askAndReturn();
    else if (at('[data-due-retry]')) load();
  });
  slot.addEventListener('input', event => {
    const item = current();
    const { name, value } = event.target;
    if (!item || !name) return;
    drafts.set(item, name, value);
    const note = body.querySelector('[data-due-unsaved]');
    if (note) note.hidden = !drafts.has(item);
  });
  slot.addEventListener('submit', event => {
    event.preventDefault();
    save();
  });
  load();
}
