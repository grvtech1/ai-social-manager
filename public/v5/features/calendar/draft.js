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

/** One question at a time: ask() resolves true (leave and lose the draft) or false (keep editing) when answer() is called. */
export function askLeave() {
  let open = null;
  return {
    ask() {
      if (open) return open.promise;
      let resolve;
      const promise = new Promise((res) => { resolve = res; });
      open = { promise, resolve };
      return promise;
    },
    answer(yes) { const q = open; open = null; q?.resolve(yes === true); },
    pending: () => open !== null,
  };
}
