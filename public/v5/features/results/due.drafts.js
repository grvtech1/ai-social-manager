// Results: typed numbers that are not saved yet, one entry per post and check-in, kept the way the Post screen keeps typing
// (core/drafts.js) so that leaving Results loses nothing.
import { createDrafts } from '../../core/drafts.js';

const fieldOf = item => `numbers-${item.label}`;
const keyOf = item => `${item.postId} ${item.label}`;
const filled = values => Object.values(values).some(value => value !== '');

function valuesOf(text) {
  try { return JSON.parse(text) ?? {}; } catch { return {}; }
}

export function createNumberDrafts({ storage }) {
  const kept = createDrafts({ storage });
  const typed = new Map(); // what is typed while this page is open: the storage may be full or switched off

  const get = item => {
    if (!typed.has(keyOf(item))) typed.set(keyOf(item), valuesOf(kept.read(item.postId, fieldOf(item), '')?.text));
    return typed.get(keyOf(item));
  };
  const drop = item => {
    typed.delete(keyOf(item));
    kept.clear(item.postId, fieldOf(item));
  };

  return Object.freeze({
    get,
    drop,
    has: item => filled(get(item)),
    set(item, name, value) {
      const next = { ...get(item), [name]: value };
      typed.set(keyOf(item), next);
      if (filled(next)) kept.save(item.postId, fieldOf(item), JSON.stringify(next), '');
      else kept.clear(item.postId, fieldOf(item));
    },
    /** `rows`: the check-ins that are due now. Typing for any other one is dropped. */
    keep(rows) {
      const due = new Set(rows.map(keyOf));
      for (const key of typed.keys()) if (!due.has(key)) typed.delete(key);
      kept.prune(/^numbers-/, (postId, field) => rows.some(row => row.postId === postId && fieldOf(row) === field));
    },
  });
}
