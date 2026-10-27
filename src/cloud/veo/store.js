// One SQLite row holds the small durable attempt/reservation ledger. No credentials or video bytes enter it.
import { conflict } from '../../core/errors.js';

export const VEO_SCHEMA_SQL = `
CREATE TABLE veo_state (
  id INTEGER PRIMARY KEY CHECK (id = 1), rev INTEGER NOT NULL DEFAULT 0,
  state_json TEXT NOT NULL DEFAULT '{"attempts":{},"spentMicros":0}'
);
INSERT INTO veo_state (id, rev, state_json) VALUES (1, 0, '{"attempts":{},"spentMicros":0}');
`;

const clone = (x) => structuredClone(x);
function decode(row) {
  let s;
  try { s = JSON.parse(row?.state_json); } catch { /* damaged state never resets spending evidence */ }
  if (!s || typeof s !== 'object' || !s.attempts || Array.isArray(s.attempts) || typeof s.attempts !== 'object'
    || !Number.isSafeInteger(s.spentMicros) || s.spentMicros < 0) throw conflict('The saved Veo ledger cannot be read', 'Restore its known-good backup before submitting another request.');
  const states = new Set(['queued', 'submitting', 'running', 'importing', 'cancel-requested', 'needs-reconciliation', 'cancelled', 'failed', 'needs-review']);
  if (Object.entries(s.attempts).some(([key, a]) => !a || a.id !== key || !/^veo_[a-zA-Z0-9_-]{1,80}$/.test(key)
    || !states.has(a.status) || !/^[a-f0-9]{64}$/.test(a.digest ?? '') || !a.intent || !a.consent?.authorizationId
    || !a.reservation || !['reserved', 'held', 'released', 'settled'].includes(a.reservation.status)
    || !Number.isSafeInteger(a.reservation.maxCostMicros) || a.reservation.maxCostMicros < 0)) throw conflict('The saved Veo attempt evidence is damaged', 'Reconcile its original records before another generation.');
  return s;
}

export function createVeoStore(db) {
  return {
    read: () => clone(decode(db.get('SELECT * FROM veo_state WHERE id = 1'))),
    transaction(fn) {
      return db.tx(() => {
        const row = db.get('SELECT * FROM veo_state WHERE id = 1');
        const state = decode(row);
        const result = fn(state);
        if (result && typeof result.then === 'function') throw new TypeError('A Veo ledger transaction must be synchronous');
        const json = JSON.stringify(state);
        if (Buffer.byteLength(json) > 8 * 1024 ** 2) throw conflict('The Veo ledger is full', 'Archive old attempts with their billing evidence before submitting again.');
        const changed = db.run('UPDATE veo_state SET state_json = ?, rev = rev + 1 WHERE id = 1 AND rev = ?', json, row.rev);
        if (Number(changed.changes) !== 1) throw conflict('The Veo ledger changed; refresh before continuing');
        return clone(result);
      });
    },
  };
}

/** The same transactional interface for unit tests. Never substituted for persistence in production. */
export function createMemoryVeoStore() {
  let state = { attempts: {}, spentMicros: 0 };
  return {
    read: () => clone(state),
    transaction(fn) {
      const next = clone(state);
      const out = fn(next);
      if (out && typeof out.then === 'function') throw new TypeError('A Veo ledger transaction must be synchronous');
      state = next;
      return clone(out);
    },
  };
}
