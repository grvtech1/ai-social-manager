// UI3, "Other tries" of the voice: each sentence with more than one try, what was heard in each, and which one he chooses.
// Pure: the answer of GET .../voice-candidates in, plain values out. The score of a try is never kept: he judges by ear.
import { mediaPath } from './make.data.js';

const list = (v) => (Array.isArray(v) ? v : []);
const text = (v) => (typeof v === 'string' ? v : '');
const ID = /^[\w:.-]{1,120}$/;
const okId = (v) => typeof v === 'string' && ID.test(v);

const takeOf = (c, i) => Object.freeze({ id: c.id, n: i + 1, url: mediaPath(c.url), heard: text(c.diagnostics?.heard).trim() });

/**
 * { versionId, units[] } or null when there is nothing to show: this voice keeps no tries (available false), or the answer
 * is not one. `units` = the sentences with more than one try, numbered as they are said; `total` = all sentences.
 */
export function triesOf(answer) {
  if (answer?.available !== true) return null;
  const all = list(answer.units);
  const units = all.map((u, i) => ({ u, n: i + 1 })).filter(({ u }) => okId(u?.id) && list(u.candidates).filter((c) => okId(c?.id)).length > 1)
    .map(({ u, n }) => {
      const takes = list(u.candidates).filter((c) => okId(c?.id)).map(takeOf);
      return Object.freeze({ id: u.id, n, text: text(u.text), now: takes.some((t) => t.id === u.selectedCandidateId) ? u.selectedCandidateId : null, takes: Object.freeze(takes) });
    });
  return Object.freeze({ versionId: text(answer.versionId), total: all.length, units: Object.freeze(units) });
}

/** What is sent: only the sentences he gave another try than the one in the video. */
export const selectionsOf = (tries, picks = {}) => list(tries?.units)
  .filter((u) => picks[u.id] && picks[u.id] !== u.now && u.takes.some((t) => t.id === picks[u.id]))
  .map((u) => ({ unitId: u.id, candidateId: picks[u.id] }));
