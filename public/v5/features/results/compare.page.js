// Results: the clicks and the requests of the comparison at the same age. The page state is replaced, never changed in place. An answer that comes
// after the page was left, or after another pair was picked or the comparison was closed, is dropped (every await is followed by `stale`).
import { STRINGS } from '../../strings/en.js';
import { compareBody, compareShell } from './compare.view.js';
import { atAge, defaultHours, pairPlan } from './compare.model.js';
import { checkEntry, entryPlan } from './compare.entry.js';
import { draftKey } from './compare.entry.view.js';
import { loadComparisons, saveNumbers } from './compare.api.js';

const T = STRINGS.results.same;
const IDLE = Object.freeze({ phase: 'idle' });
const SIDES = 'ab';

/** `put(id, markup)` draws a place and says whether it did; `draw` is the page's safe drawing; `live()` is false once the page was left. */
export function createCompare({ view, posts, api, put, draw, live }) {
  let state = IDLE;
  let token = 0;
  let sending = false;
  const set = patch => { state = { ...state, ...patch }; };
  const stale = mine => mine !== token || !live();
  const paint = () => put('#res-compare-body', draw(() => compareBody(state)));
  const focus = selector => view.querySelector(selector)?.focus();

  async function load(mine, plan) {
    const loaded = await loadComparisons(api, plan);
    if (stale(mine)) return null;
    return loaded;
  }

  async function open(picked) {
    const mine = ++token;
    const plan = pairPlan(posts, picked);
    state = { phase: plan.shared.length ? 'loading' : 'ready', plan, titles: plan.titles, results: [], unsupported: plan.unsupported, hours: 24, drafts: {}, notice: null, now: Date.now() };
    if (put('#res-compare', draw(compareShell))) paint();
    focus('#res-compare-title');
    if (!plan.shared.length) return;
    const loaded = await load(mine, plan);
    if (!loaded) return;
    state = loaded.failed ? { ...state, phase: 'failed' }
      : { ...state, phase: 'ready', results: loaded.results, hours: defaultHours(loaded.results.map(r => r.data)), now: Date.now() };
    paint();
  }

  function close() {
    token += 1;
    state = IDLE;
    put('#res-compare', '');
  }

  /** Try again: the whole pair when nothing came yet, else only the numbers (the drafts and the age on show stay). */
  async function retry() {
    const mine = ++token;
    const fresh = state.results.length === 0;
    set({ phase: fresh ? 'loading' : state.phase, notice: null });
    paint();
    const loaded = await load(mine, state.plan);
    if (!loaded) return;
    if (loaded.failed) set(fresh ? { phase: 'failed' } : { notice: { kind: 'retry', text: T.add.refreshFailed } });
    else set({ phase: 'ready', results: loaded.results, hours: fresh ? defaultHours(loaded.results.map(r => r.data)) : state.hours, now: Date.now() });
    paint();
    focus('#res-compare-title');
  }

  function showAge(hours) {
    set({ hours });
    paint();
    focus(`[data-hours="${hours}"]`);
  }

  function planFor(form) {
    const index = SIDES.indexOf(form.dataset.add);
    const data = state.results.map(r => r.data).find(d => d[SIDES[index]]?.id === form.dataset.post);
    if (index < 0 || !data) return null;
    return entryPlan(data[SIDES[index]], state.hours, atAge(data, state.hours).readings[index], state.now);
  }

  const readForm = form => {
    const typed = Object.fromEntries([...form.querySelectorAll('input[name]')].map(box => [box.name, box.value]));
    const { readingAgeHours = '', ...values } = typed;
    return { values, readingAgeHours };
  };

  const withDraft = (plan, draft) => set({ drafts: { ...state.drafts, [draftKey(plan)]: draft } });
  const withoutDraft = plan => set({ drafts: Object.fromEntries(Object.entries(state.drafts).filter(([key]) => key !== draftKey(plan))) });

  async function send(plan, raw, body, form) {
    const mine = token;
    sending = true;
    const button = form.querySelector('button[type="submit"]');
    if (button) { button.disabled = true; button.textContent = T.add.saving; }
    const saved = await saveNumbers(api, plan.postId, body);
    sending = false;
    if (stale(mine)) return;
    if (!saved.ok) {
      withDraft(plan, { ...raw, errors: [], message: saved.message });
      paint();
      focus('.res-add [role="alert"]');
      return;
    }
    withoutDraft(plan);
    const loaded = await load(mine, state.plan);
    if (!loaded) return;
    if (loaded.failed) set({ notice: { kind: 'retry', text: T.add.refreshFailed } });
    else set({ results: loaded.results, notice: { kind: 'ok', text: T.add.saved }, now: Date.now() });
    paint();
    focus('#res-compare-notice');
  }

  /** True when the form was for this block. A second press while the first is on its way sends nothing. */
  function submit(form) {
    if (!form?.dataset?.add) return false;
    const plan = planFor(form);
    if (!plan || sending) return true;
    const raw = readForm(form);
    set({ notice: null }); // the last answer is old now
    const { errors, body } = checkEntry(plan, raw);
    if (errors.length) {
      withDraft(plan, { ...raw, errors });
      paint();
      focus(errors.some(e => e.field !== 'form') ? '[aria-invalid="true"]' : '.res-add [role="alert"]');
      return true;
    }
    send(plan, raw, body, form);
    return true;
  }

  /** True when the click was for this block. */
  function click(target) {
    const hours = target.closest('[data-hours]');
    const save = target.closest('form[data-add] [type="submit"]');
    if (hours) showAge(Number(hours.dataset.hours));
    else if (save) submit(save.closest('form'));
    else if (target.closest('[data-compare-retry]')) retry();
    else return false;
    return true;
  }

  return { open, close, click, submit };
}
