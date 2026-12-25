// App v5 Calendar: words he typed in a plan's form are a draft. It is kept while the plan's row is still shown, and leaving it asks first.
// Pure: no DOM, no network.
import { slotForm } from '../../../v2/features/calendar/calendar.slot.js';

const norm = (v) => ({ title: String(v.title ?? '').trim(), hook: String(v.hook ?? '').trim(), date: String(v.date ?? ''), status: String(v.status ?? ''), notes: String(v.notes ?? '').trim() });

/** True when `values` (what the form holds) differ from the plan `item`; no plan or no values: nothing to lose. */
export function isDirty(item, values) {
  if (!item || !values) return false;
  const own = norm(slotForm({ title: item.title, hook: item.hook, notes: item.notes, date: item.date, status: item.status }));
  return JSON.stringify(own) !== JSON.stringify(norm(values));
}

/**
 * One question at a time: ask(key) resolves true (leave and lose the draft) or false (keep editing) when answer() is called.
 * `key` is the plan whose form the question is about; settle(key) answers "stay" once that form is no longer the one open.
 */
export function askLeave() {
  let open = null;
  return {
    ask(key = '') {
      if (open) return open.promise;
      let resolve;
      const promise = new Promise((res) => { resolve = res; });
      open = { promise, resolve, key };
      return promise;
    },
    answer(yes) { const q = open; open = null; q?.resolve(yes === true); },
    settle(openKey) { if (open && open.key !== openKey) this.answer(false); },
    pending: () => open !== null,
  };
}

/**
 * The page's one way to change its state: the new state, and a question left open about a form that is now gone is answered "stay"
 * (Cancel, a saved form, a plan that went away: none of them is a yes to leaving, and nothing is lost, so the move he asked for is dropped).
 */
export function mergeUi(ui, patch, asker) {
  const next = Object.freeze({ ...ui, ...patch });
  asker.settle(next.editing);
  return next;
}
