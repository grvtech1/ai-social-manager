// A suggestion made from numbers holds only while the numbers do. The list brings the suggestions up to today's numbers;
// the press checks once more, at the last moment, and changes nothing when the screen showed something else.
import { currentResult } from '../analytics/learning.js';
import { conflict } from '../core/errors.js';
import { liveSpec, suggestFromResult, suggestionOf } from './experiments-live.js';
import { confirmRule, ruleRow } from './rules.js';

const changed = () => conflict('This suggestion has changed, so nothing was turned on.', 'Refresh the page to see it as it is now.');

/** The suggestions of the experiments that run themselves, as today's numbers make them. */
export function refreshSuggestions(db) {
  const cache = new Map();
  for (const exp of db.all('SELECT * FROM experiments ORDER BY created_at').filter(liveSpec)) {
    const result = currentResult(db, exp, cache);
    if (result) suggestFromResult(db, exp, result);
  }
}

/** Whether today's numbers still make the suggestion the row shows. Reads only. */
function stillHolds(db, rule) {
  const exp = db.get('SELECT * FROM experiments WHERE id = ?', rule.evidence[0].experiment);
  const result = exp ? currentResult(db, exp) : null;
  const now = result ? suggestionOf(exp, result) : null;
  return now?.key === rule.key && JSON.stringify(now.evidence) === JSON.stringify(rule.evidence);
}

/**
 * Turn a rule on for a press on a screen. `seen` is the rev that screen showed. A suggestion made by an experiment also
 * has to be what today's numbers still say. What he chooses himself (no suggestion, or one he said no to) stays his.
 */
export function confirmFromScreen(db, key, { seen, by = 'owner' } = {}) {
  const rule = ruleRow(db, key);
  if (rule && rule.status !== 'confirmed') {
    if (seen !== undefined && seen !== rule.rev) throw changed();
    // Taken back by the app: only a screen that shows it so may still apply it, as his own choice.
    if (rule.withdrawn && seen === undefined) throw changed();
    if (rule.status === 'candidate' && rule.evidence[0]?.experiment && (seen !== rule.rev || !stillHolds(db, rule))) throw changed();
  }
  return confirmRule(db, key, { by });
}
