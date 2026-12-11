// The slow reads of the Make screen, shared between its calls. The screen polls every 3 s while a shot is queued, from the
// laptop and the phone, and each call would look for Chrome (a directory walk), the Paper pack and the Kaggle week, and read the
// history tables. So: the PC readers are kept for a minute (like GET /api/preflight), the history for 15 s.
//   createSharedReads({ readers?, samples?, now? }) -> { engineMissing, risoPack, kaggleOver, samples }
// The first three are (ctx) => value, the key holds the settings they depend on (a changed setting is read at once); `samples`
// is (db) => allSamples. `readers` / `samples` replace the real readers (tests).
import { defaultReaders } from './make-signals.js';
import { allSamples } from './history.js';
import { createTtlCache } from './ttl-cache.js';

export const PC_READS_MS = 60_000;
export const HISTORY_READS_MS = 15_000;

export function createSharedReads({ readers = {}, samples = allSamples, now = Date.now } = {}) {
  const cache = createTtlCache({ now });
  const base = { ...defaultReaders, ...Object.fromEntries(Object.entries(readers).filter(([, read]) => typeof read === 'function')) };
  const shared = (name, keyOf) => (ctx) => cache.get(`${name}:${keyOf(ctx)}`, PC_READS_MS, () => base[name](ctx));
  return Object.freeze({
    engineMissing: shared('engineMissing', (ctx) => JSON.stringify(ctx.settings?.engineReels ?? null)),
    risoPack: shared('risoPack', () => ''),
    kaggleOver: shared('kaggleOver', (ctx) => JSON.stringify(ctx.settings?.cloud ?? null)),
    samples: (db) => cache.get('samples', HISTORY_READS_MS, () => samples(db)),
  });
}
