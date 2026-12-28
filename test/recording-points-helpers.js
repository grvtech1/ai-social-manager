// A made-up recording whose points are known: one take for each point (t1 for the hook, t2 for p1, ...), two sentences in each.
import { take } from './first-edit-helpers.js';
import { madeSentences } from './first-edit-db-helpers.js';
import { firstPackage } from './v5-edit-first-fixture.js';

const KEEP = { use: true, reason: null, sameAs: null };
const WORDS = 18; // in a sentence: two of them fill a point, so every take is a point of its own

/** { pkg: the first edit of it, takes: [{ id, words }] }. */
export function recordingOf(points, seed = 7) {
  const said = madeSentences(points * 2, seed, WORDS);
  const takes = Array.from({ length: points }, (_, i) => take(`t${i + 1}`, said.slice(2 * i, 2 * i + 2)));
  return { pkg: firstPackage({ takes, answer: said.map(() => KEEP) }), takes };
}

/** The points as one line each: "p1 explanation: in out". */
export const shape = (pkg) => pkg.scenes.map((s) => `${s.id} ${s.role}: ${pkg.takePlan.lines.filter((l) => l.sceneId === s.id).map((l) => (l.status === 'kept' ? 'in' : 'out')).join(' ')}`);
