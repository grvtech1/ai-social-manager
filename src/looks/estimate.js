// How long a shot takes, from his own earlier runs only (P1D plan, PR D1). Pure. There is no default number: with no usable
// history the answer is "no history yet" and `minutes` is null.
//   estimateLook({ look, shotSeconds, samples })
//     samples: [{ look, seconds, ms }] of SUCCEEDED runs, oldest first (Paper drawing: { look, ms } per line, the stills run's ms / count).
//   -> { minutes: number | null, label, basis: 'history' | 'instant' | 'none', samples: K, note? }
import { HISTORY_KEEP } from './limits.js';

export const INSTANT_LOOKS = Object.freeze(['face', 'text']); // nothing to wait for
export const PER_LINE_LOOKS = Object.freeze(['riso']); // timed per line; one run makes every line
export const PAPER_NOTE = 'One run makes every Paper line.';

const MS_PER_MIN = 60_000;
const FAILED = /^(failed|error|cancelled|canceled)$/i;
const NO_HISTORY = 'no history yet';

const positive = (n) => typeof n === 'number' && Number.isFinite(n) && n > 0;
const freeze = (answer) => Object.freeze(answer);

/** A run counts when it is of this look, did not fail, and has a real time (and, unless timed per line, a real shot length). */
function usable(sample, look, perLine) {
  if (!sample || sample.look !== look || sample.ok === false) return false;
  if (FAILED.test(String(sample.state ?? '')) || FAILED.test(String(sample.status ?? ''))) return false;
  return positive(sample.ms) && (perLine || positive(sample.seconds));
}

function median(numbers) {
  const sorted = [...numbers].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const runsWord = (k) => `${k} earlier run${k === 1 ? '' : 's'}`;

export function estimateLook({ look, shotSeconds, samples }) {
  if (INSTANT_LOOKS.includes(look)) return freeze({ minutes: 0, label: 'ready', basis: 'instant', samples: 0 });
  const perLine = PER_LINE_LOOKS.includes(look);
  const note = perLine ? { note: PAPER_NOTE } : {};
  const used = (samples ?? []).filter((s) => usable(s, look, perLine)).slice(-HISTORY_KEEP);
  if (!used.length) return freeze({ minutes: null, label: NO_HISTORY, basis: 'none', samples: 0, ...note });
  if (perLine) {
    const minutes = Math.ceil(median(used.map((s) => s.ms)) / MS_PER_MIN);
    return freeze({ minutes, label: `about ${minutes} min per line from ${runsWord(used.length)}`, basis: 'history', samples: used.length, ...note });
  }
  if (!positive(shotSeconds)) return freeze({ minutes: null, label: 'shot length unknown', basis: 'none', samples: used.length });
  const minutes = Math.ceil((median(used.map((s) => s.ms / s.seconds)) * shotSeconds) / MS_PER_MIN);
  return freeze({ minutes, label: `about ${minutes} min from ${runsWord(used.length)}`, basis: 'history', samples: used.length });
}
